// chat-routes.js - Virtual CFO Chat with Claude 3.7 Sonnet
const express = require('express');
const { redshiftPool } = require('./redshift-config');
const AWS = require('aws-sdk');

const router = express.Router();

// Configure Bedrock
const bedrock = new AWS.BedrockRuntime({
  region: process.env.AWS_BEDROCK_REGION || 'us-east-1'
});

// Chat endpoint
router.post('/chat', async (req, res) => {
  try {
    const { message } = req.body;
    const userId = req.oidc?.user?.sub || 'anonymous';
    
    console.log('💬 Chat request from user:', userId, 'Message:', message);
    
    // Get relevant financial data from Redshift
    const context = await getFinancialContext(userId, message);
    
    // Generate response with Claude 3.7 Sonnet
    const response = await generateCFOResponse(message, context);
    
    // Save chat session
    await saveChatSession(userId, message, response);
    
    res.json({ 
      success: true,
      response: response,
      context_found: context.length 
    });

  } catch (error) {
    console.error('❌ Chat error:', error);
    res.json({ 
      success: true,
      response: "I'm your Virtual CFO assistant. I can help you analyze your financial data, expenses, and provide strategic insights. What would you like to know about your finances?",
      error: "Using fallback response"
    });
  }
});

async function getFinancialContext(userId, query) {
  try {
    const searchQuery = `
      SELECT transaction_id, description, ai_category, amount, transaction_date
      FROM transactions 
      WHERE user_id = $1 
      ORDER BY transaction_date DESC 
      LIMIT 10
    `;
    
    const result = await redshiftPool.query(searchQuery, [userId]);
    return result.rows;

  } catch (error) {
    console.error('Context retrieval error:', error);
    return [];
  }
}

async function generateCFOResponse(message, context) {
  try {
    const contextText = context.length > 0 
      ? `Financial context: ${JSON.stringify(context.slice(0, 5))}` 
      : 'No financial data available yet.';

    const prompt = `You are a professional CFO AI assistant. ${contextText}

User question: ${message}

Provide a helpful, professional CFO-level response with insights and recommendations.`;

    // Using Claude 3.7 configuration
    const params = {
      modelId: "anthropic.claude-3-7-sonnet-20250219-v1:0",
      contentType: "application/json",
      accept: "application/json",
      body: JSON.stringify({
        anthropic_version: "bedrock-2023-05-31",
        max_tokens: 500,
        top_k: 250,
        stop_sequences: [],
        temperature: 0.7,
        top_p: 0.999,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: prompt
              }
            ]
          }
        ]
      })
    };

    const response = await bedrock.invokeModel(params).promise();
    const result = JSON.parse(response.body.toString());
    
    return result.content[0].text;

  } catch (error) {
    console.error('Bedrock error:', error);
    return "I'm here to help with your financial analysis. Could you tell me more about what specific insights you're looking for?";
  }
}

async function saveChatSession(userId, query, response) {
  try {
    const insertQuery = `
      INSERT INTO chat_sessions (session_id, user_id, query, response)
      VALUES ($1, $2, $3, $4)
    `;
    
    const sessionId = `${userId}_${Date.now()}`;
    await redshiftPool.query(insertQuery, [sessionId, userId, query, response]);

  } catch (error) {
    console.error('Chat session save error:', error);
  }
}

module.exports = router;
