// Main Express application file - Document Processing with MongoDB and LLM
require('dotenv').config(); // Load environment variables first

const express = require('express');
const { auth, requiresAuth } = require('express-openid-connect');
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
// Auto-deployment test - [current time]
// Import database models
const User = require('./models/User');
const Upload = require('./models/Upload');

// Import processing function
const { processUpload } = require('./processing/llm');

// Enable debug logging for troubleshooting
process.env.DEBUG = 'express-openid-connect:*';

// Create Express app
const app = express();

// Connect to MongoDB
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('Connected to MongoDB'))
  .catch(err => console.error('MongoDB connection error:', err));

// Middleware
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// Create necessary directories
const uploadsDir = path.join(__dirname, 'uploads');
const resultsDir = path.join(__dirname, 'results');

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

if (!fs.existsSync(resultsDir)) {
  fs.mkdirSync(resultsDir, { recursive: true });
}

// Set up multer for folder uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    // Get Auth0 user ID and sanitize it
    const userId = req.oidc.user.sub.replace(/[|:]/g, '_');
    
    // Create user folder if it doesn't exist
    const userDir = path.join(uploadsDir, userId);
    if (!fs.existsSync(userDir)) {
      fs.mkdirSync(userDir, { recursive: true });
    }
    
    // Add upload ID to create unique upload folder
    const uploadId = req.uploadId || Date.now().toString();
    req.uploadId = uploadId;
    
    const uploadDir = path.join(userDir, uploadId);
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    
    // Store uploadDir for later use
    req.uploadDir = uploadDir;
    
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    // Handle folder structure preservation
    const relativePath = file.originalname;
    
    // Extract directory path from the file path
    const dirPath = path.dirname(relativePath);
    
    // Create the directory if it doesn't exist and it's not just "."
    if (dirPath && dirPath !== ".") {
      const nestedDir = path.join(req.uploadDir, dirPath);
      if (!fs.existsSync(nestedDir)) {
        fs.mkdirSync(nestedDir, { recursive: true });
      }
    }
    
    // Use the filename portion
    cb(null, path.basename(relativePath));
  }
});

const upload = multer({ 
  storage: storage,
  limits: { 
    fileSize: 50 * 1024 * 1024, // 50MB per file
    files: 100 // Maximum 100 files per upload
  }
});

// Auth0 configuration using environment variables
const config = {
  authRequired: false,
  auth0Logout: true,
  baseURL: process.env.AUTH0_BASE_URL,
  clientID: process.env.AUTH0_CLIENT_ID,
  issuerBaseURL: process.env.AUTH0_ISSUER_BASE_URL,
  clientSecret: process.env.AUTH0_CLIENT_SECRET,
  secret: process.env.AUTH0_SECRET,
  routes: {
    callback: '/callback',
    login: false
  },
  authorizationParams: {
    response_type: 'code',
    scope: 'openid profile email'
  }
};

// Auth router setup
app.use(auth(config));

// Custom login route
app.get('/login', (req, res) => {
  if (req.oidc.isAuthenticated()) {
    return res.redirect('/');
  }

  res.oidc.login({
    returnTo: '/'
  });
});

// Direct login route (for troubleshooting)
app.get('/direct-login', (req, res) => {
  const authUrl = `${config.issuerBaseURL}/authorize?` + 
    `client_id=${config.clientID}&` +
    `redirect_uri=${encodeURIComponent(config.baseURL)}/callback&` +
    `response_type=code&` +
    `scope=openid%20profile%20email`;
  
  console.log('Redirecting to:', authUrl);
  res.redirect(authUrl);
});

// Root route
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Profile route
app.get('/profile', requiresAuth(), (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'profile.html'));
});

// Auth status endpoint
app.get('/api/auth/status', (req, res) => {
  res.json({
    isAuthenticated: req.oidc.isAuthenticated(),
    user: req.oidc.isAuthenticated() ? req.oidc.user : null
  });
});

// Auth check endpoint (alternative name for compatibility)
app.get('/api/auth/check', (req, res) => {
  res.json({
    isAuthenticated: req.oidc.isAuthenticated(),
    user: req.oidc.isAuthenticated() ? req.oidc.user : null
  });
});

// Middleware to check authentication for API routes
function requiresAuthAPI() {
  return (req, res, next) => {
    if (!req.oidc.isAuthenticated()) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    next();
  };
}

// Route to handle folder uploads
app.post('/upload', requiresAuthAPI(), upload.array('files'), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ success: false, error: 'No files uploaded' });
    }

    // Get or create user
    let user = await User.findOne({ auth0Id: req.oidc.user.sub });
    if (!user) {
      user = await User.create({
        auth0Id: req.oidc.user.sub,
        email: req.oidc.user.email || 'unknown@example.com'
      });
    }
    
    // Create an upload record
    const folderName = req.body.folderName || 'Uploaded Folder';
    const uploadRecord = await Upload.create({
      userId: user._id,
      originalName: folderName,
      serverPath: req.uploadDir,
      status: 'pending'
    });
    
    console.log(`Upload successful: ${req.files.length} files uploaded to ${req.uploadDir}`);
    res.json({ success: true, uploadId: uploadRecord._id });
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ success: false, error: 'Upload failed: ' + error.message });
  }
});

// Get user's uploads
app.get('/api/uploads', requiresAuthAPI(), async (req, res) => {
  try {
    // Find user
    const user = await User.findOne({ auth0Id: req.oidc.user.sub });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Get uploads for this user
    const uploads = await Upload.find({ userId: user._id }).sort({ uploadDate: -1 });
    
    res.json({ uploads });
  } catch (error) {
    console.error('Error getting uploads:', error);
    res.status(500).json({ error: 'Failed to get uploads' });
  }
});

// Process an upload
app.post('/api/process/:uploadId', requiresAuthAPI(), async (req, res) => {
  try {
    // Find user
    const user = await User.findOne({ auth0Id: req.oidc.user.sub });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Get upload
    const upload = await Upload.findOne({ 
      _id: req.params.uploadId,
      userId: user._id
    });
    
    if (!upload) {
      return res.status(404).json({ error: 'Upload not found' });
    }
    
    if (upload.status === 'processing') {
      return res.status(400).json({ error: 'Already processing' });
    }
    
    // Start processing (runs in background)
    processUpload(upload._id)
      .then((result) => {
        console.log('Processing completed for upload:', upload._id, result);
      })
      .catch(err => {
        console.error('Processing error for upload:', upload._id, err);
      });
    
    res.json({ success: true, message: 'Processing started' });
  } catch (error) {
    console.error('Process request error:', error);
    res.status(500).json({ error: 'Failed to start processing' });
  }
});

// Download results
app.get('/download/:uploadId', requiresAuth(), async (req, res) => {
  try {
    // Find user
    const user = await User.findOne({ auth0Id: req.oidc.user.sub });
    if (!user) {
      return res.status(404).send('User not found');
    }
    
    // Get upload
    const upload = await Upload.findOne({ 
      _id: req.params.uploadId,
      userId: user._id
    });
    
    if (!upload) {
      return res.status(404).send('Upload not found');
    }
    
    if (upload.status !== 'completed') {
      return res.status(400).send('Processing not complete');
    }
    
    if (!upload.resultPath || !fs.existsSync(upload.resultPath)) {
      return res.status(404).send('Result file not found');
    }
    
    // Send the result file
    res.download(upload.resultPath, `result_${upload.originalName}.txt`);
  } catch (error) {
    console.error('Download error:', error);
    res.status(500).send('Download failed');
  }
});

// Debug route for Auth0 authentication
app.get('/auth-debug', (req, res) => {
  res.json({
    isAuthenticated: req.oidc.isAuthenticated(),
    user: req.oidc.isAuthenticated() ? req.oidc.user : null,
    authError: req.query.error,
    authErrorDesc: req.query.error_description
  });
});

// Social login routes
app.get('/login/google', (req, res) => {
  res.oidc.login({
    returnTo: '/',
    authorizationParams: {
      connection: 'google-oauth2',
      scope: 'openid profile email'
    }
  });
});

app.get('/login/facebook', (req, res) => {
  res.oidc.login({
    returnTo: '/',
    authorizationParams: {
      connection: 'facebook',
      scope: 'openid profile email'
    }
  });
});

app.get('/login/apple', (req, res) => {
  res.oidc.login({
    returnTo: '/',
    authorizationParams: {
      connection: 'apple',
      scope: 'openid profile email'
    }
  });
});

// API to get user stats (mock data for now)
app.get('/api/user/stats', requiresAuthAPI(), async (req, res) => {
  try {
    const user = await User.findOne({ auth0Id: req.oidc.user.sub });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const uploads = await Upload.find({ userId: user._id });
    const completedUploads = uploads.filter(upload => upload.status === 'completed');
    
    res.json({
      documentsProcessed: uploads.length,
      completedProcessing: completedUploads.length,
      pendingProcessing: uploads.filter(upload => upload.status === 'pending').length,
      errorCount: uploads.filter(upload => upload.status === 'error').length,
      memberSince: user.createdAt
    });
  } catch (error) {
    console.error('Error getting user stats:', error);
    res.status(500).json({ error: 'Failed to get user stats' });
  }
});

// API to get user activity (mock data for now)
app.get('/api/user/activity', requiresAuthAPI(), async (req, res) => {
  try {
    const user = await User.findOne({ auth0Id: req.oidc.user.sub });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const uploads = await Upload.find({ userId: user._id }).sort({ uploadDate: -1 }).limit(10);
    
    const activity = uploads.map((upload, index) => ({
      id: upload._id,
      type: 'upload',
      description: `Uploaded: ${upload.originalName}`,
      timestamp: upload.uploadDate.toISOString(),
      status: upload.status
    }));
    
    res.json(activity);
  } catch (error) {
    console.error('Error getting user activity:', error);
    res.status(500).json({ error: 'Failed to get user activity' });
  }
});

// Check for required files and warn if missing
const requiredFiles = ['index.html', 'profile.html', '404.html', 'error.html'];
for (const file of requiredFiles) {
  try {
    fs.accessSync(path.join(__dirname, 'public', file));
  } catch (error) {
    console.warn(`Warning: Required file ${file} not found in public folder. You may need to create this file.`);
  }
}

// Custom 404 page
app.use((req, res) => {
  try {
    res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  } catch (error) {
    res.status(404).json({ error: 'Page not found' });
  }
});

// Error handler
app.use((err, req, res, next) => {
  console.error('Application error:', err.stack);
  
  // Handle multer errors specifically
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File too large' });
    }
    if (err.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({ error: 'Too many files' });
    }
  }
  
  try {
    res.status(500).sendFile(path.join(__dirname, 'public', 'error.html'));
  } catch (error) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Add Redshift and Chat functionality
const { createTables } = require('./redshift-config');
const chatRoutes = require('./chat-routes');

// Initialize Redshift tables
createTables();

// Add chat routes
app.use('/api', chatRoutes);

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Document Processing Server running on http://localhost:${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`MongoDB: ${mongoose.connection.readyState === 1 ? 'Connected' : 'Disconnected'}`);
  console.log(`Open your browser to view the application at http://localhost:${PORT}`);
});
