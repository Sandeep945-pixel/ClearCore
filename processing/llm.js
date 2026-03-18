// processing/llm.js - Enhanced Qwen 3 for Categorization + Error Handling
const { redshiftPool } = require('../redshift-config');
const AWS = require('aws-sdk');
const fetch = require('node-fetch');
const Papa = require('papaparse'); // Better CSV parsing

// Configure S3
const s3 = new AWS.S3();

async function processUpload(uploadId) {
  try {
    console.log(`🔄 Starting processing for upload: ${uploadId}`);
    
    const Upload = require('../models/Upload');
    const upload = await Upload.findById(uploadId);
    
    if (!upload) {
      throw new Error('Upload not found');
    }

    if (!upload.s3Files || upload.s3Files.length === 0) {
      throw new Error('No files found in upload');
    }

    await Upload.findByIdAndUpdate(uploadId, { 
      status: 'processing',
      processingStartedAt: new Date()
    });

    let totalProcessed = 0;
    let totalErrors = 0;

    // Process each file
    for (const fileInfo of upload.s3Files) {
      try {
        if (fileInfo.mimetype === 'text/csv' || fileInfo.originalName.endsWith('.csv')) {
          const result = await processCSVFile(fileInfo, uploadId, upload.userId);
          totalProcessed += result.processed;
          totalErrors += result.errors;
        } else {
          console.log(`⏭️ Skipping non-CSV file: ${fileInfo.originalName}`);
        }
      } catch (fileError) {
        console.error(`❌ Error processing file ${fileInfo.originalName}:`, fileError);
        totalErrors++;
      }
    }

    // Update upload status
    await Upload.findByIdAndUpdate(uploadId, { 
      status: 'completed',
      completedAt: new Date(),
      processedTransactions: totalProcessed,
      errorCount: totalErrors
    });

    // Save summary to S3
    await saveSummaryToS3(uploadId, upload.userId, {
      totalProcessed,
      totalErrors,
      filesProcessed: upload.s3Files.length,
      completedAt: new Date().toISOString()
    });

    console.log(`✅ Processing completed for upload: ${uploadId} (${totalProcessed} processed, ${totalErrors} errors)`);
    return { success: true, uploadId, totalProcessed, totalErrors };

  } catch (error) {
    console.error(`❌ Processing error for upload ${uploadId}:`, error);
    
    const Upload = require('../models/Upload');
    await Upload.findByIdAndUpdate(uploadId, { 
      status: 'error',
      errorMessage: error.message,
      errorAt: new Date()
    });
    
    throw error;
  }
}

async function processCSVFile(fileInfo, uploadId, userId) {
  try {
    console.log(`📄 Processing CSV file: ${fileInfo.originalName}`);
    
    // Download file from S3
    const s3Params = {
      Bucket: process.env.S3_BUCKET_NAME,
      Key: fileInfo.s3Key
    };
    
    const s3Object = await s3.getObject(s3Params).promise();
    const csvContent = s3Object.Body.toString('utf-8');
    
    // Enhanced CSV parsing with Papa Parse
    const parseResult = Papa.parse(csvContent, {
      header: true,
      skipEmptyLines: true,
      trimHeaders: true,
      dynamicTyping: false // Keep as strings for better control
    });

    if (parseResult.errors.length > 0) {
      console.warn(`⚠️ CSV parsing warnings:`, parseResult.errors);
    }

    const dataRows = parseResult.data;
    const headers = parseResult.meta.fields;

    console.log(`📊 Found ${dataRows.length} transactions to process with Qwen 3`);
    console.log(`📋 Headers detected: ${headers.join(', ')}`);

    // Validate required columns
    const requiredFields = ['description', 'amount', 'date'];
    const availableFields = headers.map(h => h.toLowerCase());
    const missingFields = requiredFields.filter(field => 
      !availableFields.some(af => af.includes(field) || 
                                  af.includes(field.replace('description', 'memo')) ||
                                  af.includes(field.replace('description', 'payee')))
    );

    if (missingFields.length > 0) {
      console.warn(`⚠️ Some required fields missing: ${missingFields.join(', ')}`);
    }

    let processedCount = 0;
    let errorCount = 0;
    const maxTransactions = Math.min(dataRows.length, 100); // Increased limit

    // Process in smaller batches for better performance
    const batchSize = 5;
    for (let i = 0; i < maxTransactions; i += batchSize) {
      const batch = dataRows.slice(i, Math.min(i + batchSize, maxTransactions));
      
      // Process batch concurrently (but respect rate limits)
      const batchPromises = batch.map(async (row, batchIndex) => {
        const globalIndex = i + batchIndex;
        try {
          await processTransactionWithQwen(row, headers, userId, uploadId, globalIndex);
          return { success: true, index: globalIndex };
        } catch (error) {
          console.error(`❌ Error processing transaction ${globalIndex}:`, error);
          return { success: false, index: globalIndex, error: error.message };
        }
      });

      const batchResults = await Promise.all(batchPromises);
      
      // Count results
      batchResults.forEach(result => {
        if (result.success) {
          processedCount++;
        } else {
          errorCount++;
        }
      });

      // Progress logging
      if ((i + batchSize) % 20 === 0 || i + batchSize >= maxTransactions) {
        console.log(`⏳ Processed ${Math.min(i + batchSize, maxTransactions)}/${maxTransactions} transactions (${processedCount} successful, ${errorCount} errors)`);
      }
      
      // Rate limiting between batches
      if (i + batchSize < maxTransactions) {
        await new Promise(resolve => setTimeout(resolve, 2000)); // 2 second delay between batches
      }
    }

    console.log(`✅ CSV processing complete: ${processedCount} transactions categorized, ${errorCount} errors`);
    return { processed: processedCount, errors: errorCount };

  } catch (error) {
    console.error('❌ CSV processing error:', error);
    throw error;
  }
}

async function processTransactionWithQwen(transactionData, headers, userId, uploadId, rowIndex) {
  try {
    // More flexible field extraction
    const description = extractField(transactionData, ['description', 'memo', 'payee', 'transaction_description', 'details']) || 'Unknown transaction';
    const amountStr = extractField(transactionData, ['amount', 'debit', 'credit', 'transaction_amount', 'value']) || '0';
    const dateStr = extractField(transactionData, ['date', 'transaction_date', 'posting_date', 'effective_date']) || new Date().toISOString().split('T')[0];
    
    // Better amount parsing
    let amount = 0;
    try {
      // Remove currency symbols, commas, and handle negative numbers
      const cleanAmount = amountStr.toString().replace(/[\$,\s]/g, '');
      amount = parseFloat(cleanAmount) || 0;
      
      // Handle credit/debit logic
      const debitAmount = extractField(transactionData, ['debit']) || '0';
      const creditAmount = extractField(transactionData, ['credit']) || '0';
      
      if (debitAmount && parseFloat(debitAmount.replace(/[\$,\s]/g, '')) > 0) {
        amount = -Math.abs(parseFloat(debitAmount.replace(/[\$,\s]/g, '')));
      } else if (creditAmount && parseFloat(creditAmount.replace(/[\$,\s]/g, '')) > 0) {
        amount = Math.abs(parseFloat(creditAmount.replace(/[\$,\s]/g, '')));
      }
    } catch (amountError) {
      console.warn(`⚠️ Amount parsing error for transaction ${rowIndex}:`, amountError);
      amount = 0;
    }

    // Validate date
    let formattedDate = dateStr;
    try {
      const parsedDate = new Date(dateStr);
      if (isNaN(parsedDate.getTime())) {
        formattedDate = new Date().toISOString().split('T')[0];
      } else {
        formattedDate = parsedDate.toISOString().split('T')[0];
      }
    } catch (dateError) {
      console.warn(`⚠️ Date parsing error for transaction ${rowIndex}:`, dateError);
      formattedDate = new Date().toISOString().split('T')[0];
    }

    // Skip if no meaningful description
    if (!description || description.trim().length < 3) {
      console.log(`⏭️ Skipping transaction ${rowIndex}: insufficient description`);
      return;
    }

    // Call Qwen 3 for categorization
    const categorization = await callQwen3ForCategorization(description, amount);

    // Enhanced insert query with more fields
    const insertQuery = `
      INSERT INTO transactions (
        transaction_id, user_id, upload_id, upload_date, transaction_date, amount,
        description, ai_category, ai_subcategory, vendor_name,
        confidence_score, insights, tags, raw_data
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      ON CONFLICT (transaction_id) DO UPDATE SET
        ai_category = EXCLUDED.ai_category,
        ai_subcategory = EXCLUDED.ai_subcategory,
        vendor_name = EXCLUDED.vendor_name,
        confidence_score = EXCLUDED.confidence_score,
        insights = EXCLUDED.insights,
        tags = EXCLUDED.tags,
        updated_at = GETDATE()
    `;

    const values = [
      `${uploadId}_${rowIndex}`,
      userId,
      uploadId,
      new Date(),
      formattedDate,
      amount,
      description.substring(0, 500), // Limit description length
      categorization.category,
      categorization.subcategory,
      categorization.vendor,
      categorization.confidence,
      JSON.stringify(categorization.insights || []),
      JSON.stringify(categorization.tags || []),
      JSON.stringify(transactionData) // Store raw data for debugging
    ];

    await redshiftPool.query(insertQuery, values);
    console.log(`✅ Transaction ${rowIndex} categorized: ${categorization.category} (${categorization.confidence * 100}% confidence)`);

  } catch (error) {
    console.error(`❌ Error processing transaction ${rowIndex}:`, error);
    throw error; // Re-throw to be caught by calling function
  }
}

// Helper function to extract fields with multiple possible names
function extractField(data, fieldNames) {
  for (const fieldName of fieldNames) {
    // Try exact match first
    if (data[fieldName] !== undefined && data[fieldName] !== null && data[fieldName] !== '') {
      return data[fieldName];
    }
    
    // Try case-insensitive match
    const lowerFieldName = fieldName.toLowerCase();
    for (const [key, value] of Object.entries(data)) {
      if (key.toLowerCase() === lowerFieldName && value !== undefined && value !== null && value !== '') {
        return value;
      }
    }
    
    // Try partial match
    for (const [key, value] of Object.entries(data)) {
      if (key.toLowerCase().includes(lowerFieldName) && value !== undefined && value !== null && value !== '') {
        return value;
      }
    }
  }
  
  return null;
}

async function callQwen3ForCategorization(description, amount) {
  const maxRetries = 3;
  let lastError;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`🤖 Calling Qwen 3 (attempt ${attempt}): "${description.substring(0, 50)}..." ($${amount})`);
      
      const prompt = `Categorize this expense. Return valid JSON only.

Transaction: "${description}"
Amount: ${amount}

Format:
{"category": "Office Expenses", "subcategory": "Supplies", "vendor": "Amazon", "confidence": 0.95}

Categories: Office, Technology, Marketing, Travel, Services, Utilities, Insurance, Legal, Rent, Meals, Transport, Equipment, Software, Revenue, Banking, Taxes

JSON:`;

      // Use environment variable for model flexibility
      const modelEndpoint = process.env.QWEN_MODEL_ENDPOINT || 'https://api-inference.huggingface.co/models/Qwen/Qwen2.5-72B-Instruct';
      
      const response = await fetch(modelEndpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.HUGGINGFACE_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: prompt,
          parameters: {
            max_new_tokens: 400,
            temperature: 0.1,
            do_sample: false,
            return_full_text: false
          }
        })
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Qwen 3 API error: ${response.status} - ${response.statusText} - ${errorText}`);
      }

      const result = await response.json();
      
      // Handle different response formats
      let qwenOutput = '';
      if (Array.isArray(result) && result.length > 0) {
        qwenOutput = result[0]?.generated_text || '';
      } else if (result.generated_text) {
        qwenOutput = result.generated_text;
      } else {
        throw new Error('Unexpected response format from Qwen 3');
      }
      
      // Extract JSON from response
      const jsonMatch = qwenOutput.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          const categorization = JSON.parse(jsonMatch[0]);
          
          // Validate required fields
          if (!categorization.category || !categorization.vendor) {
            throw new Error('Missing required fields in Qwen response');
          }
          
          // Ensure confidence is a number
          categorization.confidence = parseFloat(categorization.confidence) || 0.5;
          
          console.log(`✅ Qwen 3 categorized as: ${categorization.category} (${categorization.confidence})`);
          return categorization;
        } catch (parseError) {
          throw new Error(`JSON parsing error: ${parseError.message}`);
        }
      } else {
        throw new Error('No valid JSON found in Qwen response');
      }

    } catch (error) {
      lastError = error;
      console.error(`❌ Qwen 3 API error (attempt ${attempt}):`, error.message);
      
      if (attempt < maxRetries) {
        console.log(`🔄 Retrying in ${attempt * 2} seconds...`);
        await new Promise(resolve => setTimeout(resolve, attempt * 2000));
      }
    }
  }

  // All retries failed, use fallback
  console.log('🔄 All Qwen 3 attempts failed, falling back to rule-based categorization');
  return categorizeTransactionRuleBased(description, amount);
}

function categorizeTransactionRuleBased(description, amount) {
  const desc = description.toLowerCase();
  
  // Enhanced rule-based categorization
  const rules = [
    {
      keywords: ['office', 'supplies', 'staples', 'paper', 'pen', 'desk'],
      category: "Office Expenses",
      subcategory: "Supplies",
      insights: ["office supplies", "tax deductible"],
      tags: ["office", "supplies", "business"]
    },
    {
      keywords: ['software', 'subscription', 'saas', 'app', 'license'],
      category: "Technology",
      subcategory: "Software",
      insights: ["business software", "recurring expense"],
      tags: ["technology", "software", "subscription"]
    },
    {
      keywords: ['marketing', 'advertising', 'facebook', 'google ads', 'promotion'],
      category: "Marketing",
      subcategory: "Advertising",
      insights: ["marketing expense", "customer acquisition"],
      tags: ["marketing", "advertising", "growth"]
    },
    {
      keywords: ['travel', 'hotel', 'flight', 'uber', 'taxi', 'rental car'],
      category: "Travel",
      subcategory: "Transportation",
      insights: ["business travel", "tax deductible"],
      tags: ["travel", "transportation", "business"]
    },
    {
      keywords: ['meal', 'restaurant', 'food', 'lunch', 'dinner', 'catering'],
      category: "Meals",
      subcategory: "Business Meals",
      insights: ["business meal", "50% deductible"],
      tags: ["meals", "entertainment", "business"]
    },
    {
      keywords: ['internet', 'phone', 'utility', 'electricity', 'water', 'gas'],
      category: "Utilities",
      subcategory: "Communication",
      insights: ["utility expense", "tax deductible"],
      tags: ["utilities", "operating expense", "business"]
    }
  ];

  for (const rule of rules) {
    if (rule.keywords.some(keyword => desc.includes(keyword))) {
      return {
        category: rule.category,
        subcategory: rule.subcategory,
        vendor: extractVendor(description),
        confidence: 0.7,
        insights: rule.insights,
        tags: rule.tags
      };
    }
  }
  
  return {
    category: "General Business Expense",
    subcategory: "Miscellaneous",
    vendor: extractVendor(description),
    confidence: 0.5,
    insights: ["needs review", "uncategorized"],
    tags: ["general", "review needed"]
  };
}

function extractVendor(description) {
  const commonVendors = [
    'Amazon', 'Google', 'Microsoft', 'Apple', 'Adobe', 'Salesforce', 
    'Zoom', 'Slack', 'Shopify', 'Square', 'PayPal', 'Stripe',
    'Walmart', 'Target', 'Starbucks', 'McDonald\'s', 'Subway',
    'Uber', 'Lyft', 'Airbnb', 'Netflix', 'Spotify'
  ];
  
  const desc = description.toLowerCase();
  for (const vendor of commonVendors) {
    if (desc.includes(vendor.toLowerCase())) {
      return vendor;
    }
  }
  
  // Extract likely vendor name (first meaningful word)
  const words = description.split(/[\s\-_]+/).filter(word => 
    word.length > 2 && 
    !/^\d+$/.test(word) && // Not just numbers
    !['the', 'and', 'for', 'with', 'from'].includes(word.toLowerCase())
  );
  
  return words[0] || 'Unknown Vendor';
}

// Save processing summary to S3
async function saveSummaryToS3(uploadId, userId, summary) {
  try {
    const sanitizedUserId = userId.toString().replace(/[|:]/g, '_');
    const s3Key = `processed/${sanitizedUserId}/${uploadId}/processing_summary.json`;
    
    const uploadParams = {
      Bucket: process.env.S3_BUCKET_NAME,
      Key: s3Key,
      Body: JSON.stringify(summary, null, 2),
      ContentType: 'application/json',
      Metadata: {
        'summary-type': 'processing-results',
        'upload-id': uploadId,
        'user-id': sanitizedUserId
      }
    };

    await s3.upload(uploadParams).promise();
    console.log(`📄 Processing summary saved to S3: ${s3Key}`);
  } catch (error) {
    console.error('❌ Failed to save summary to S3:', error);
    // Don't throw error - this is not critical
  }
}

module.exports = { processUpload };const { spawn } = require('child_process');
const fs = require('fs').promises;
const path = require('path');
const Upload = require('../models/Upload');

/**
 * Main function to process uploaded CSV files for expense classification
 * @param {string} uploadId - MongoDB ObjectId of the upload
 * @returns {Object} Processing result
 */
async function processUpload(uploadId) {
  let upload;
  
  try {
    console.log(`Starting CSV expense classification for upload: ${uploadId}`);
    
    // Get upload record and mark as processing
    upload = await Upload.findById(uploadId).populate('userId');
    if (!upload) {
      throw new Error('Upload not found');
    }
    
    // Mark upload as processing
    await upload.startProcessing();
    console.log(`Upload ${uploadId} marked as processing`);
    
    // Find CSV files in upload folder
    const csvFiles = await findCSVFiles(upload.serverPath);
    console.log(`Found ${csvFiles.length} CSV files in upload`);
    
    if (csvFiles.length === 0) {
      throw new Error('No CSV files found in upload');
    }
    
    // Process the first CSV file (or combine multiple if needed)
    const csvFile = csvFiles[0]; // For now, process first CSV only
    console.log(`Processing CSV file: ${csvFile}`);
    
    // Call Python script for expense classification
    const processingResult = await callPythonClassifier(csvFile, uploadId);
    
    // Save results and update upload record
    const resultPath = await saveResults(uploadId, processingResult);
    await upload.completeProcessing(resultPath);
    
    console.log(`CSV processing completed for upload: ${uploadId}`);
    return { 
      success: true, 
      resultPath,
      ...processingResult
    };
    
  } catch (error) {
    console.error(`CSV processing failed for upload ${uploadId}:`, error);
    
    // Mark upload as error
    if (upload) {
      await upload.markAsError(error.message);
    }
    
    return { 
      success: false, 
      error: error.message,
      uploadId 
    };
  }
}

/**
 * Find CSV files in upload directory
 * @param {string} dirPath - Directory path to search
 * @returns {Array} Array of CSV file paths
 */
async function findCSVFiles(dirPath) {
  const csvFiles = [];
  
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      
      if (entry.isDirectory()) {
        // Recursively search subdirectories
        const subFiles = await findCSVFiles(fullPath);
        csvFiles.push(...subFiles);
      } else if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.csv') {
        csvFiles.push(fullPath);
      }
    }
  } catch (error) {
    console.error(`Error reading directory ${dirPath}:`, error);
  }
  
  return csvFiles;
}

/**
 * Call Python CSV analyzer script
 * @param {string} csvFilePath - Path to CSV file
 * @param {string} uploadId - Upload ID
 * @returns {Promise<Object>} Classification results
 */
async function callPythonClassifier(csvFilePath, uploadId) {
  return new Promise((resolve, reject) => {
    console.log(`Calling Python classifier for: ${csvFilePath}`);
    
    // Path to Python script
    const scriptPath = path.join(__dirname, '../csv_analyzer.py');
    
    // Spawn Python process
    const pythonProcess = spawn('python', [scriptPath, csvFilePath, uploadId], {
      cwd: __dirname,
      env: {
        ...process.env,
        PYTHONPATH: __dirname,
        HUGGINGFACE_API_KEY: process.env.HUGGINGFACE_API_KEY
      }
    });
    
    let stdout = '';
    let stderr = '';
    
    // Collect stdout
    pythonProcess.stdout.on('data', (data) => {
      const output = data.toString();
      console.log(`Python stdout: ${output}`);
      stdout += output;
    });
    
    // Collect stderr
    pythonProcess.stderr.on('data', (data) => {
      const error = data.toString();
      console.error(`Python stderr: ${error}`);
      stderr += error;
    });
    
    // Handle process completion
    pythonProcess.on('close', (code) => {
      console.log(`Python process exited with code: ${code}`);
      
      if (code === 0) {
        try {
          // Parse JSON output from Python script
          const result = JSON.parse(stdout.trim());
          console.log(`Python processing successful:`, result.status);
          resolve(result);
        } catch (parseError) {
          console.error('Error parsing Python output:', parseError);
          console.error('Raw stdout:', stdout);
          reject(new Error(`Failed to parse Python output: ${parseError.message}`));
        }
      } else {
        console.error(`Python script failed with code ${code}`);
        console.error('Stderr:', stderr);
        
        // Try to parse error output
        try {
          const errorResult = JSON.parse(stderr.trim());
          reject(new Error(errorResult.error || 'Python processing failed'));
        } catch {
          reject(new Error(`Python script failed: ${stderr || 'Unknown error'}`));
        }
      }
    });
    
    // Handle process errors
    pythonProcess.on('error', (error) => {
      console.error('Failed to start Python process:', error);
      reject(new Error(`Failed to start Python classifier: ${error.message}`));
    });
    
    // Set timeout (5 minutes for processing)
    const timeout = setTimeout(() => {
      pythonProcess.kill();
      reject(new Error('Python processing timeout (5 minutes)'));
    }, 5 * 60 * 1000);
    
    // Clear timeout on completion
    pythonProcess.on('close', () => {
      clearTimeout(timeout);
    });
  });
}

/**
 * Save processing results to file
 * @param {string} uploadId - Upload ID
 * @param {Object} results - Processing results
 * @returns {string} Path to saved results file
 */
async function saveResults(uploadId, results) {
  try {
    const resultsDir = path.join(__dirname, '../results');
    
    // Ensure results directory exists
    try {
      await fs.access(resultsDir);
    } catch {
      await fs.mkdir(resultsDir, { recursive: true });
    }
    
    // Save detailed results as JSON
    const jsonResultPath = path.join(resultsDir, `result_${uploadId}.json`);
    await fs.writeFile(jsonResultPath, JSON.stringify(results, null, 2), 'utf8');
    
    // The CSV file is already saved by Python script
    const csvResultPath = path.join(resultsDir, `result_${uploadId}.csv`);
    
    console.log(`Results saved to: ${jsonResultPath}`);
    return csvResultPath; // Return CSV path for download
    
  } catch (error) {
    console.error('Error saving results:', error);
    throw new Error(`Failed to save results: ${error.message}`);
  }
}

/**
 * Get processing queue status
 * @returns {Object} Queue status information
 */
async function getProcessingQueueStatus() {
  try {
    const pendingUploads = await Upload.find({ status: 'pending' });
    const processingUploads = await Upload.find({ status: 'processing' });
    
    return {
      pendingCount: pendingUploads.length,
      processingCount: processingUploads.length,
      totalInQueue: pendingUploads.length + processingUploads.length
    };
  } catch (error) {
    console.error('Error getting queue status:', error);
    return { pendingCount: 0, processingCount: 0, totalInQueue: 0 };
  }
}

// Export functions
module.exports = {
  processUpload,
  getProcessingQueueStatus
};
// processing/llm.js - Enhanced Qwen 3 for Categorization + Error Handling
const { redshiftPool } = require('../redshift-config');
const AWS = require('aws-sdk');
const fetch = require('node-fetch');
const Papa = require('papaparse'); // Better CSV parsing

// Configure S3
const s3 = new AWS.S3();

async function processUpload(uploadId) {
  try {
    console.log(`🔄 Starting processing for upload: ${uploadId}`);
    
    const Upload = require('../models/Upload');
    const upload = await Upload.findById(uploadId);
    
    if (!upload) {
      throw new Error('Upload not found');
    }

    if (!upload.s3Files || upload.s3Files.length === 0) {
      throw new Error('No files found in upload');
    }

    await Upload.findByIdAndUpdate(uploadId, { 
      status: 'processing',
      processingStartedAt: new Date()
    });

    let totalProcessed = 0;
    let totalErrors = 0;

    // Process each file
    for (const fileInfo of upload.s3Files) {
      try {
        if (fileInfo.mimetype === 'text/csv' || fileInfo.originalName.endsWith('.csv')) {
          const result = await processCSVFile(fileInfo, uploadId, upload.userId);
          totalProcessed += result.processed;
          totalErrors += result.errors;
        } else {
          console.log(`⏭️ Skipping non-CSV file: ${fileInfo.originalName}`);
        }
      } catch (fileError) {
        console.error(`❌ Error processing file ${fileInfo.originalName}:`, fileError);
        totalErrors++;
      }
    }

    // Update upload status
    await Upload.findByIdAndUpdate(uploadId, { 
      status: 'completed',
      completedAt: new Date(),
      processedTransactions: totalProcessed,
      errorCount: totalErrors
    });

    // Save summary to S3
    await saveSummaryToS3(uploadId, upload.userId, {
      totalProcessed,
      totalErrors,
      filesProcessed: upload.s3Files.length,
      completedAt: new Date().toISOString()
    });

    console.log(`✅ Processing completed for upload: ${uploadId} (${totalProcessed} processed, ${totalErrors} errors)`);
    return { success: true, uploadId, totalProcessed, totalErrors };

  } catch (error) {
    console.error(`❌ Processing error for upload ${uploadId}:`, error);
    
    const Upload = require('../models/Upload');
    await Upload.findByIdAndUpdate(uploadId, { 
      status: 'error',
      errorMessage: error.message,
      errorAt: new Date()
    });
    
    throw error;
  }
}

async function processCSVFile(fileInfo, uploadId, userId) {
  try {
    console.log(`📄 Processing CSV file: ${fileInfo.originalName}`);
    
    // Download file from S3
    const s3Params = {
      Bucket: process.env.S3_BUCKET_NAME,
      Key: fileInfo.s3Key
    };
    
    const s3Object = await s3.getObject(s3Params).promise();
    const csvContent = s3Object.Body.toString('utf-8');
    
    // Enhanced CSV parsing with Papa Parse
    const parseResult = Papa.parse(csvContent, {
      header: true,
      skipEmptyLines: true,
      trimHeaders: true,
      dynamicTyping: false // Keep as strings for better control
    });

    if (parseResult.errors.length > 0) {
      console.warn(`⚠️ CSV parsing warnings:`, parseResult.errors);
    }

    const dataRows = parseResult.data;
    const headers = parseResult.meta.fields;

    console.log(`📊 Found ${dataRows.length} transactions to process with Qwen 3`);
    console.log(`📋 Headers detected: ${headers.join(', ')}`);

    // Validate required columns
    const requiredFields = ['description', 'amount', 'date'];
    const availableFields = headers.map(h => h.toLowerCase());
    const missingFields = requiredFields.filter(field => 
      !availableFields.some(af => af.includes(field) || 
                                  af.includes(field.replace('description', 'memo')) ||
                                  af.includes(field.replace('description', 'payee')))
    );

    if (missingFields.length > 0) {
      console.warn(`⚠️ Some required fields missing: ${missingFields.join(', ')}`);
    }

    let processedCount = 0;
    let errorCount = 0;
    const maxTransactions = Math.min(dataRows.length, 100); // Increased limit

    // Process in smaller batches for better performance
    const batchSize = 5;
    for (let i = 0; i < maxTransactions; i += batchSize) {
      const batch = dataRows.slice(i, Math.min(i + batchSize, maxTransactions));
      
      // Process batch concurrently (but respect rate limits)
      const batchPromises = batch.map(async (row, batchIndex) => {
        const globalIndex = i + batchIndex;
        try {
          await processTransactionWithQwen(row, headers, userId, uploadId, globalIndex);
          return { success: true, index: globalIndex };
        } catch (error) {
          console.error(`❌ Error processing transaction ${globalIndex}:`, error);
          return { success: false, index: globalIndex, error: error.message };
        }
      });

      const batchResults = await Promise.all(batchPromises);
      
      // Count results
      batchResults.forEach(result => {
        if (result.success) {
          processedCount++;
        } else {
          errorCount++;
        }
      });

      // Progress logging
      if ((i + batchSize) % 20 === 0 || i + batchSize >= maxTransactions) {
        console.log(`⏳ Processed ${Math.min(i + batchSize, maxTransactions)}/${maxTransactions} transactions (${processedCount} successful, ${errorCount} errors)`);
      }
      
      // Rate limiting between batches
      if (i + batchSize < maxTransactions) {
        await new Promise(resolve => setTimeout(resolve, 2000)); // 2 second delay between batches
      }
    }

    console.log(`✅ CSV processing complete: ${processedCount} transactions categorized, ${errorCount} errors`);
    return { processed: processedCount, errors: errorCount };

  } catch (error) {
    console.error('❌ CSV processing error:', error);
    throw error;
  }
}

async function processTransactionWithQwen(transactionData, headers, userId, uploadId, rowIndex) {
  try {
    // More flexible field extraction
    const description = extractField(transactionData, ['description', 'memo', 'payee', 'transaction_description', 'details']) || 'Unknown transaction';
    const amountStr = extractField(transactionData, ['amount', 'debit', 'credit', 'transaction_amount', 'value']) || '0';
    const dateStr = extractField(transactionData, ['date', 'transaction_date', 'posting_date', 'effective_date']) || new Date().toISOString().split('T')[0];
    
    // Better amount parsing
    let amount = 0;
    try {
      // Remove currency symbols, commas, and handle negative numbers
      const cleanAmount = amountStr.toString().replace(/[\$,\s]/g, '');
      amount = parseFloat(cleanAmount) || 0;
      
      // Handle credit/debit logic
      const debitAmount = extractField(transactionData, ['debit']) || '0';
      const creditAmount = extractField(transactionData, ['credit']) || '0';
      
      if (debitAmount && parseFloat(debitAmount.replace(/[\$,\s]/g, '')) > 0) {
        amount = -Math.abs(parseFloat(debitAmount.replace(/[\$,\s]/g, '')));
      } else if (creditAmount && parseFloat(creditAmount.replace(/[\$,\s]/g, '')) > 0) {
        amount = Math.abs(parseFloat(creditAmount.replace(/[\$,\s]/g, '')));
      }
    } catch (amountError) {
      console.warn(`⚠️ Amount parsing error for transaction ${rowIndex}:`, amountError);
      amount = 0;
    }

    // Validate date
    let formattedDate = dateStr;
    try {
      const parsedDate = new Date(dateStr);
      if (isNaN(parsedDate.getTime())) {
        formattedDate = new Date().toISOString().split('T')[0];
      } else {
        formattedDate = parsedDate.toISOString().split('T')[0];
      }
    } catch (dateError) {
      console.warn(`⚠️ Date parsing error for transaction ${rowIndex}:`, dateError);
      formattedDate = new Date().toISOString().split('T')[0];
    }

    // Skip if no meaningful description
    if (!description || description.trim().length < 3) {
      console.log(`⏭️ Skipping transaction ${rowIndex}: insufficient description`);
      return;
    }

    // Call Qwen 3 for categorization
    const categorization = await callQwen3ForCategorization(description, amount);

    // Enhanced insert query with more fields
    const insertQuery = `
      INSERT INTO transactions (
        transaction_id, user_id, upload_id, upload_date, transaction_date, amount,
        description, ai_category, ai_subcategory, vendor_name,
        confidence_score, insights, tags, raw_data
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      ON CONFLICT (transaction_id) DO UPDATE SET
        ai_category = EXCLUDED.ai_category,
        ai_subcategory = EXCLUDED.ai_subcategory,
        vendor_name = EXCLUDED.vendor_name,
        confidence_score = EXCLUDED.confidence_score,
        insights = EXCLUDED.insights,
        tags = EXCLUDED.tags,
        updated_at = GETDATE()
    `;

    const values = [
      `${uploadId}_${rowIndex}`,
      userId,
      uploadId,
      new Date(),
      formattedDate,
      amount,
      description.substring(0, 500), // Limit description length
      categorization.category,
      categorization.subcategory,
      categorization.vendor,
      categorization.confidence,
      JSON.stringify(categorization.insights || []),
      JSON.stringify(categorization.tags || []),
      JSON.stringify(transactionData) // Store raw data for debugging
    ];

    await redshiftPool.query(insertQuery, values);
    console.log(`✅ Transaction ${rowIndex} categorized: ${categorization.category} (${categorization.confidence * 100}% confidence)`);

  } catch (error) {
    console.error(`❌ Error processing transaction ${rowIndex}:`, error);
    throw error; // Re-throw to be caught by calling function
  }
}

// Helper function to extract fields with multiple possible names
function extractField(data, fieldNames) {
  for (const fieldName of fieldNames) {
    // Try exact match first
    if (data[fieldName] !== undefined && data[fieldName] !== null && data[fieldName] !== '') {
      return data[fieldName];
    }
    
    // Try case-insensitive match
    const lowerFieldName = fieldName.toLowerCase();
    for (const [key, value] of Object.entries(data)) {
      if (key.toLowerCase() === lowerFieldName && value !== undefined && value !== null && value !== '') {
        return value;
      }
    }
    
    // Try partial match
    for (const [key, value] of Object.entries(data)) {
      if (key.toLowerCase().includes(lowerFieldName) && value !== undefined && value !== null && value !== '') {
        return value;
      }
    }
  }
  
  return null;
}

async function callQwen3ForCategorization(description, amount) {
  const maxRetries = 3;
  let lastError;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`🤖 Calling Qwen 3 (attempt ${attempt}): "${description.substring(0, 50)}..." ($${amount})`);
      
      const prompt = `Categorize this expense. Return valid JSON only.

Transaction: "${description}"
Amount: ${amount}

Format:
{"category": "Office Expenses", "subcategory": "Supplies", "vendor": "Amazon", "confidence": 0.95}

Categories: Office, Technology, Marketing, Travel, Services, Utilities, Insurance, Legal, Rent, Meals, Transport, Equipment, Software, Revenue, Banking, Taxes

JSON:`;

      // Use environment variable for model flexibility
      const modelEndpoint = process.env.QWEN_MODEL_ENDPOINT || 'https://api-inference.huggingface.co/models/Qwen/Qwen2.5-72B-Instruct';
      
      const response = await fetch(modelEndpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.HUGGINGFACE_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: prompt,
          parameters: {
            max_new_tokens: 400,
            temperature: 0.1,
            do_sample: false,
            return_full_text: false
          }
        })
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Qwen 3 API error: ${response.status} - ${response.statusText} - ${errorText}`);
      }

      const result = await response.json();
      
      // Handle different response formats
      let qwenOutput = '';
      if (Array.isArray(result) && result.length > 0) {
        qwenOutput = result[0]?.generated_text || '';
      } else if (result.generated_text) {
        qwenOutput = result.generated_text;
      } else {
        throw new Error('Unexpected response format from Qwen 3');
      }
      
      // Extract JSON from response
      const jsonMatch = qwenOutput.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          const categorization = JSON.parse(jsonMatch[0]);
          
          // Validate required fields
          if (!categorization.category || !categorization.vendor) {
            throw new Error('Missing required fields in Qwen response');
          }
          
          // Ensure confidence is a number
          categorization.confidence = parseFloat(categorization.confidence) || 0.5;
          
          console.log(`✅ Qwen 3 categorized as: ${categorization.category} (${categorization.confidence})`);
          return categorization;
        } catch (parseError) {
          throw new Error(`JSON parsing error: ${parseError.message}`);
        }
      } else {
        throw new Error('No valid JSON found in Qwen response');
      }

    } catch (error) {
      lastError = error;
      console.error(`❌ Qwen 3 API error (attempt ${attempt}):`, error.message);
      
      if (attempt < maxRetries) {
        console.log(`🔄 Retrying in ${attempt * 2} seconds...`);
        await new Promise(resolve => setTimeout(resolve, attempt * 2000));
      }
    }
  }

  // All retries failed, use fallback
  console.log('🔄 All Qwen 3 attempts failed, falling back to rule-based categorization');
  return categorizeTransactionRuleBased(description, amount);
}

function categorizeTransactionRuleBased(description, amount) {
  const desc = description.toLowerCase();
  
  // Enhanced rule-based categorization
  const rules = [
    {
      keywords: ['office', 'supplies', 'staples', 'paper', 'pen', 'desk'],
      category: "Office Expenses",
      subcategory: "Supplies",
      insights: ["office supplies", "tax deductible"],
      tags: ["office", "supplies", "business"]
    },
    {
      keywords: ['software', 'subscription', 'saas', 'app', 'license'],
      category: "Technology",
      subcategory: "Software",
      insights: ["business software", "recurring expense"],
      tags: ["technology", "software", "subscription"]
    },
    {
      keywords: ['marketing', 'advertising', 'facebook', 'google ads', 'promotion'],
      category: "Marketing",
      subcategory: "Advertising",
      insights: ["marketing expense", "customer acquisition"],
      tags: ["marketing", "advertising", "growth"]
    },
    {
      keywords: ['travel', 'hotel', 'flight', 'uber', 'taxi', 'rental car'],
      category: "Travel",
      subcategory: "Transportation",
      insights: ["business travel", "tax deductible"],
      tags: ["travel", "transportation", "business"]
    },
    {
      keywords: ['meal', 'restaurant', 'food', 'lunch', 'dinner', 'catering'],
      category: "Meals",
      subcategory: "Business Meals",
      insights: ["business meal", "50% deductible"],
      tags: ["meals", "entertainment", "business"]
    },
    {
      keywords: ['internet', 'phone', 'utility', 'electricity', 'water', 'gas'],
      category: "Utilities",
      subcategory: "Communication",
      insights: ["utility expense", "tax deductible"],
      tags: ["utilities", "operating expense", "business"]
    }
  ];

  for (const rule of rules) {
    if (rule.keywords.some(keyword => desc.includes(keyword))) {
      return {
        category: rule.category,
        subcategory: rule.subcategory,
        vendor: extractVendor(description),
        confidence: 0.7,
        insights: rule.insights,
        tags: rule.tags
      };
    }
  }
  
  return {
    category: "General Business Expense",
    subcategory: "Miscellaneous",
    vendor: extractVendor(description),
    confidence: 0.5,
    insights: ["needs review", "uncategorized"],
    tags: ["general", "review needed"]
  };
}

function extractVendor(description) {
  const commonVendors = [
    'Amazon', 'Google', 'Microsoft', 'Apple', 'Adobe', 'Salesforce', 
    'Zoom', 'Slack', 'Shopify', 'Square', 'PayPal', 'Stripe',
    'Walmart', 'Target', 'Starbucks', 'McDonald\'s', 'Subway',
    'Uber', 'Lyft', 'Airbnb', 'Netflix', 'Spotify'
  ];
  
  const desc = description.toLowerCase();
  for (const vendor of commonVendors) {
    if (desc.includes(vendor.toLowerCase())) {
      return vendor;
    }
  }
  
  // Extract likely vendor name (first meaningful word)
  const words = description.split(/[\s\-_]+/).filter(word => 
    word.length > 2 && 
    !/^\d+$/.test(word) && // Not just numbers
    !['the', 'and', 'for', 'with', 'from'].includes(word.toLowerCase())
  );
  
  return words[0] || 'Unknown Vendor';
}

// Save processing summary to S3
async function saveSummaryToS3(uploadId, userId, summary) {
  try {
    const sanitizedUserId = userId.toString().replace(/[|:]/g, '_');
    const s3Key = `processed/${sanitizedUserId}/${uploadId}/processing_summary.json`;
    
    const uploadParams = {
      Bucket: process.env.S3_BUCKET_NAME,
      Key: s3Key,
      Body: JSON.stringify(summary, null, 2),
      ContentType: 'application/json',
      Metadata: {
        'summary-type': 'processing-results',
        'upload-id': uploadId,
        'user-id': sanitizedUserId
      }
    };

    await s3.upload(uploadParams).promise();
    console.log(`📄 Processing summary saved to S3: ${s3Key}`);
  } catch (error) {
    console.error('❌ Failed to save summary to S3:', error);
    // Don't throw error - this is not critical
  }
}

module.exports = { processUpload };
// processing/llm.js - Enhanced Qwen 3 for Categorization + Error Handling
const { redshiftPool } = require('../redshift-config');
const AWS = require('aws-sdk');
const fetch = require('node-fetch');
const Papa = require('papaparse'); // Better CSV parsing

// Configure S3
const s3 = new AWS.S3();

async function processUpload(uploadId) {
  try {
    console.log(`🔄 Starting processing for upload: ${uploadId}`);
    
    const Upload = require('../models/Upload');
    const upload = await Upload.findById(uploadId);
    
    if (!upload) {
      throw new Error('Upload not found');
    }

    if (!upload.s3Files || upload.s3Files.length === 0) {
      throw new Error('No files found in upload');
    }

    await Upload.findByIdAndUpdate(uploadId, { 
      status: 'processing',
      processingStartedAt: new Date()
    });

    let totalProcessed = 0;
    let totalErrors = 0;

    // Process each file
    for (const fileInfo of upload.s3Files) {
      try {
        if (fileInfo.mimetype === 'text/csv' || fileInfo.originalName.endsWith('.csv')) {
          const result = await processCSVFile(fileInfo, uploadId, upload.userId);
          totalProcessed += result.processed;
          totalErrors += result.errors;
        } else {
          console.log(`⏭️ Skipping non-CSV file: ${fileInfo.originalName}`);
        }
      } catch (fileError) {
        console.error(`❌ Error processing file ${fileInfo.originalName}:`, fileError);
        totalErrors++;
      }
    }

    // Update upload status
    await Upload.findByIdAndUpdate(uploadId, { 
      status: 'completed',
      completedAt: new Date(),
      processedTransactions: totalProcessed,
      errorCount: totalErrors
    });

    // Save summary to S3
    await saveSummaryToS3(uploadId, upload.userId, {
      totalProcessed,
      totalErrors,
      filesProcessed: upload.s3Files.length,
      completedAt: new Date().toISOString()
    });

    console.log(`✅ Processing completed for upload: ${uploadId} (${totalProcessed} processed, ${totalErrors} errors)`);
    return { success: true, uploadId, totalProcessed, totalErrors };

  } catch (error) {
    console.error(`❌ Processing error for upload ${uploadId}:`, error);
    
    const Upload = require('../models/Upload');
    await Upload.findByIdAndUpdate(uploadId, { 
      status: 'error',
      errorMessage: error.message,
      errorAt: new Date()
    });
    
    throw error;
  }
}

async function processCSVFile(fileInfo, uploadId, userId) {
  try {
    console.log(`📄 Processing CSV file: ${fileInfo.originalName}`);
    
    // Download file from S3
    const s3Params = {
      Bucket: process.env.S3_BUCKET_NAME,
      Key: fileInfo.s3Key
    };
    
    const s3Object = await s3.getObject(s3Params).promise();
    const csvContent = s3Object.Body.toString('utf-8');
    
    // Enhanced CSV parsing with Papa Parse
    const parseResult = Papa.parse(csvContent, {
      header: true,
      skipEmptyLines: true,
      trimHeaders: true,
      dynamicTyping: false // Keep as strings for better control
    });

    if (parseResult.errors.length > 0) {
      console.warn(`⚠️ CSV parsing warnings:`, parseResult.errors);
    }

    const dataRows = parseResult.data;
    const headers = parseResult.meta.fields;

    console.log(`📊 Found ${dataRows.length} transactions to process with Qwen 3`);
    console.log(`📋 Headers detected: ${headers.join(', ')}`);

    // Validate required columns
    const requiredFields = ['description', 'amount', 'date'];
    const availableFields = headers.map(h => h.toLowerCase());
    const missingFields = requiredFields.filter(field => 
      !availableFields.some(af => af.includes(field) || 
                                  af.includes(field.replace('description', 'memo')) ||
                                  af.includes(field.replace('description', 'payee')))
    );

    if (missingFields.length > 0) {
      console.warn(`⚠️ Some required fields missing: ${missingFields.join(', ')}`);
    }

    let processedCount = 0;
    let errorCount = 0;
    const maxTransactions = Math.min(dataRows.length, 100); // Increased limit

    // Process in smaller batches for better performance
    const batchSize = 5;
    for (let i = 0; i < maxTransactions; i += batchSize) {
      const batch = dataRows.slice(i, Math.min(i + batchSize, maxTransactions));
      
      // Process batch concurrently (but respect rate limits)
      const batchPromises = batch.map(async (row, batchIndex) => {
        const globalIndex = i + batchIndex;
        try {
          await processTransactionWithQwen(row, headers, userId, uploadId, globalIndex);
          return { success: true, index: globalIndex };
        } catch (error) {
          console.error(`❌ Error processing transaction ${globalIndex}:`, error);
          return { success: false, index: globalIndex, error: error.message };
        }
      });

      const batchResults = await Promise.all(batchPromises);
      
      // Count results
      batchResults.forEach(result => {
        if (result.success) {
          processedCount++;
        } else {
          errorCount++;
        }
      });

      // Progress logging
      if ((i + batchSize) % 20 === 0 || i + batchSize >= maxTransactions) {
        console.log(`⏳ Processed ${Math.min(i + batchSize, maxTransactions)}/${maxTransactions} transactions (${processedCount} successful, ${errorCount} errors)`);
      }
      
      // Rate limiting between batches
      if (i + batchSize < maxTransactions) {
        await new Promise(resolve => setTimeout(resolve, 2000)); // 2 second delay between batches
      }
    }

    console.log(`✅ CSV processing complete: ${processedCount} transactions categorized, ${errorCount} errors`);
    return { processed: processedCount, errors: errorCount };

  } catch (error) {
    console.error('❌ CSV processing error:', error);
    throw error;
  }
}

async function processTransactionWithQwen(transactionData, headers, userId, uploadId, rowIndex) {
  try {
    // More flexible field extraction
    const description = extractField(transactionData, ['description', 'memo', 'payee', 'transaction_description', 'details']) || 'Unknown transaction';
    const amountStr = extractField(transactionData, ['amount', 'debit', 'credit', 'transaction_amount', 'value']) || '0';
    const dateStr = extractField(transactionData, ['date', 'transaction_date', 'posting_date', 'effective_date']) || new Date().toISOString().split('T')[0];
    
    // Better amount parsing
    let amount = 0;
    try {
      // Remove currency symbols, commas, and handle negative numbers
      const cleanAmount = amountStr.toString().replace(/[\$,\s]/g, '');
      amount = parseFloat(cleanAmount) || 0;
      
      // Handle credit/debit logic
      const debitAmount = extractField(transactionData, ['debit']) || '0';
      const creditAmount = extractField(transactionData, ['credit']) || '0';
      
      if (debitAmount && parseFloat(debitAmount.replace(/[\$,\s]/g, '')) > 0) {
        amount = -Math.abs(parseFloat(debitAmount.replace(/[\$,\s]/g, '')));
      } else if (creditAmount && parseFloat(creditAmount.replace(/[\$,\s]/g, '')) > 0) {
        amount = Math.abs(parseFloat(creditAmount.replace(/[\$,\s]/g, '')));
      }
    } catch (amountError) {
      console.warn(`⚠️ Amount parsing error for transaction ${rowIndex}:`, amountError);
      amount = 0;
    }

    // Validate date
    let formattedDate = dateStr;
    try {
      const parsedDate = new Date(dateStr);
      if (isNaN(parsedDate.getTime())) {
        formattedDate = new Date().toISOString().split('T')[0];
      } else {
        formattedDate = parsedDate.toISOString().split('T')[0];
      }
    } catch (dateError) {
      console.warn(`⚠️ Date parsing error for transaction ${rowIndex}:`, dateError);
      formattedDate = new Date().toISOString().split('T')[0];
    }

    // Skip if no meaningful description
    if (!description || description.trim().length < 3) {
      console.log(`⏭️ Skipping transaction ${rowIndex}: insufficient description`);
      return;
    }

    // Call Qwen 3 for categorization
    const categorization = await callQwen3ForCategorization(description, amount);

    // Enhanced insert query with more fields
    const insertQuery = `
      INSERT INTO transactions (
        transaction_id, user_id, upload_id, upload_date, transaction_date, amount,
        description, ai_category, ai_subcategory, vendor_name,
        confidence_score, insights, tags, raw_data
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      ON CONFLICT (transaction_id) DO UPDATE SET
        ai_category = EXCLUDED.ai_category,
        ai_subcategory = EXCLUDED.ai_subcategory,
        vendor_name = EXCLUDED.vendor_name,
        confidence_score = EXCLUDED.confidence_score,
        insights = EXCLUDED.insights,
        tags = EXCLUDED.tags,
        updated_at = GETDATE()
    `;

    const values = [
      `${uploadId}_${rowIndex}`,
      userId,
      uploadId,
      new Date(),
      formattedDate,
      amount,
      description.substring(0, 500), // Limit description length
      categorization.category,
      categorization.subcategory,
      categorization.vendor,
      categorization.confidence,
      JSON.stringify(categorization.insights || []),
      JSON.stringify(categorization.tags || []),
      JSON.stringify(transactionData) // Store raw data for debugging
    ];

    await redshiftPool.query(insertQuery, values);
    console.log(`✅ Transaction ${rowIndex} categorized: ${categorization.category} (${categorization.confidence * 100}% confidence)`);

  } catch (error) {
    console.error(`❌ Error processing transaction ${rowIndex}:`, error);
    throw error; // Re-throw to be caught by calling function
  }
}

// Helper function to extract fields with multiple possible names
function extractField(data, fieldNames) {
  for (const fieldName of fieldNames) {
    // Try exact match first
    if (data[fieldName] !== undefined && data[fieldName] !== null && data[fieldName] !== '') {
      return data[fieldName];
    }
    
    // Try case-insensitive match
    const lowerFieldName = fieldName.toLowerCase();
    for (const [key, value] of Object.entries(data)) {
      if (key.toLowerCase() === lowerFieldName && value !== undefined && value !== null && value !== '') {
        return value;
      }
    }
    
    // Try partial match
    for (const [key, value] of Object.entries(data)) {
      if (key.toLowerCase().includes(lowerFieldName) && value !== undefined && value !== null && value !== '') {
        return value;
      }
    }
  }
  
  return null;
}

async function callQwen3ForCategorization(description, amount) {
  const maxRetries = 3;
  let lastError;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`🤖 Calling Qwen 3 (attempt ${attempt}): "${description.substring(0, 50)}..." ($${amount})`);
      
      const prompt = `Categorize this expense. Return valid JSON only.

Transaction: "${description}"
Amount: ${amount}

Format:
{"category": "Office Expenses", "subcategory": "Supplies", "vendor": "Amazon", "confidence": 0.95}

Categories: Office, Technology, Marketing, Travel, Services, Utilities, Insurance, Legal, Rent, Meals, Transport, Equipment, Software, Revenue, Banking, Taxes

JSON:`;

      // Use environment variable for model flexibility
      const modelEndpoint = process.env.QWEN_MODEL_ENDPOINT || 'https://api-inference.huggingface.co/models/Qwen/Qwen2.5-72B-Instruct';
      
      const response = await fetch(modelEndpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.HUGGINGFACE_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: prompt,
          parameters: {
            max_new_tokens: 400,
            temperature: 0.1,
            do_sample: false,
            return_full_text: false
          }
        })
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Qwen 3 API error: ${response.status} - ${response.statusText} - ${errorText}`);
      }

      const result = await response.json();
      
      // Handle different response formats
      let qwenOutput = '';
      if (Array.isArray(result) && result.length > 0) {
        qwenOutput = result[0]?.generated_text || '';
      } else if (result.generated_text) {
        qwenOutput = result.generated_text;
      } else {
        throw new Error('Unexpected response format from Qwen 3');
      }
      
      // Extract JSON from response
      const jsonMatch = qwenOutput.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          const categorization = JSON.parse(jsonMatch[0]);
          
          // Validate required fields
          if (!categorization.category || !categorization.vendor) {
            throw new Error('Missing required fields in Qwen response');
          }
          
          // Ensure confidence is a number
          categorization.confidence = parseFloat(categorization.confidence) || 0.5;
          
          console.log(`✅ Qwen 3 categorized as: ${categorization.category} (${categorization.confidence})`);
          return categorization;
        } catch (parseError) {
          throw new Error(`JSON parsing error: ${parseError.message}`);
        }
      } else {
        throw new Error('No valid JSON found in Qwen response');
      }

    } catch (error) {
      lastError = error;
      console.error(`❌ Qwen 3 API error (attempt ${attempt}):`, error.message);
      
      if (attempt < maxRetries) {
        console.log(`🔄 Retrying in ${attempt * 2} seconds...`);
        await new Promise(resolve => setTimeout(resolve, attempt * 2000));
      }
    }
  }

  // All retries failed, use fallback
  console.log('🔄 All Qwen 3 attempts failed, falling back to rule-based categorization');
  return categorizeTransactionRuleBased(description, amount);
}

function categorizeTransactionRuleBased(description, amount) {
  const desc = description.toLowerCase();
  
  // Enhanced rule-based categorization
  const rules = [
    {
      keywords: ['office', 'supplies', 'staples', 'paper', 'pen', 'desk'],
      category: "Office Expenses",
      subcategory: "Supplies",
      insights: ["office supplies", "tax deductible"],
      tags: ["office", "supplies", "business"]
    },
    {
      keywords: ['software', 'subscription', 'saas', 'app', 'license'],
      category: "Technology",
      subcategory: "Software",
      insights: ["business software", "recurring expense"],
      tags: ["technology", "software", "subscription"]
    },
    {
      keywords: ['marketing', 'advertising', 'facebook', 'google ads', 'promotion'],
      category: "Marketing",
      subcategory: "Advertising",
      insights: ["marketing expense", "customer acquisition"],
      tags: ["marketing", "advertising", "growth"]
    },
    {
      keywords: ['travel', 'hotel', 'flight', 'uber', 'taxi', 'rental car'],
      category: "Travel",
      subcategory: "Transportation",
      insights: ["business travel", "tax deductible"],
      tags: ["travel", "transportation", "business"]
    },
    {
      keywords: ['meal', 'restaurant', 'food', 'lunch', 'dinner', 'catering'],
      category: "Meals",
      subcategory: "Business Meals",
      insights: ["business meal", "50% deductible"],
      tags: ["meals", "entertainment", "business"]
    },
    {
      keywords: ['internet', 'phone', 'utility', 'electricity', 'water', 'gas'],
      category: "Utilities",
      subcategory: "Communication",
      insights: ["utility expense", "tax deductible"],
      tags: ["utilities", "operating expense", "business"]
    }
  ];

  for (const rule of rules) {
    if (rule.keywords.some(keyword => desc.includes(keyword))) {
      return {
        category: rule.category,
        subcategory: rule.subcategory,
        vendor: extractVendor(description),
        confidence: 0.7,
        insights: rule.insights,
        tags: rule.tags
      };
    }
  }
  
  return {
    category: "General Business Expense",
    subcategory: "Miscellaneous",
    vendor: extractVendor(description),
    confidence: 0.5,
    insights: ["needs review", "uncategorized"],
    tags: ["general", "review needed"]
  };
}

function extractVendor(description) {
  const commonVendors = [
    'Amazon', 'Google', 'Microsoft', 'Apple', 'Adobe', 'Salesforce', 
    'Zoom', 'Slack', 'Shopify', 'Square', 'PayPal', 'Stripe',
    'Walmart', 'Target', 'Starbucks', 'McDonald\'s', 'Subway',
    'Uber', 'Lyft', 'Airbnb', 'Netflix', 'Spotify'
  ];
  
  const desc = description.toLowerCase();
  for (const vendor of commonVendors) {
    if (desc.includes(vendor.toLowerCase())) {
      return vendor;
    }
  }
  
  // Extract likely vendor name (first meaningful word)
  const words = description.split(/[\s\-_]+/).filter(word => 
    word.length > 2 && 
    !/^\d+$/.test(word) && // Not just numbers
    !['the', 'and', 'for', 'with', 'from'].includes(word.toLowerCase())
  );
  
  return words[0] || 'Unknown Vendor';
}

// Save processing summary to S3
async function saveSummaryToS3(uploadId, userId, summary) {
  try {
    const sanitizedUserId = userId.toString().replace(/[|:]/g, '_');
    const s3Key = `processed/${sanitizedUserId}/${uploadId}/processing_summary.json`;
    
    const uploadParams = {
      Bucket: process.env.S3_BUCKET_NAME,
      Key: s3Key,
      Body: JSON.stringify(summary, null, 2),
      ContentType: 'application/json',
      Metadata: {
        'summary-type': 'processing-results',
        'upload-id': uploadId,
        'user-id': sanitizedUserId
      }
    };

    await s3.upload(uploadParams).promise();
    console.log(`📄 Processing summary saved to S3: ${s3Key}`);
  } catch (error) {
    console.error('❌ Failed to save summary to S3:', error);
    // Don't throw error - this is not critical
  }
}

module.exports = { processUpload };
