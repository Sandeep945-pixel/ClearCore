// redshift-config.js - Redshift database configuration
const { Pool } = require('pg');

const redshiftPool = new Pool({
  user: process.env.REDSHIFT_USER,
  host: process.env.REDSHIFT_HOST,
  database: process.env.REDSHIFT_DATABASE,
  password: process.env.REDSHIFT_PASSWORD,
  port: process.env.REDSHIFT_PORT || 5439,
  ssl: {
    rejectUnauthorized: false
  }
});

// Test connection
redshiftPool.on('connect', () => {
  console.log('✅ Connected to Redshift cluster');
});

redshiftPool.on('error', (err) => {
  console.error('❌ Redshift connection error:', err);
});

// Create tables if they don't exist
const createTables = async () => {
  const createTransactionsTable = `
    CREATE TABLE IF NOT EXISTS transactions (
      transaction_id VARCHAR(50) PRIMARY KEY,
      user_id VARCHAR(50),
      upload_date DATE,
      transaction_date DATE,
      amount DECIMAL(12,2),
      description VARCHAR(500),
      original_category VARCHAR(100),
      ai_category VARCHAR(100),
      ai_subcategory VARCHAR(100),
      vendor_name VARCHAR(200),
      confidence_score DECIMAL(3,2),
      insights VARCHAR(1000)
    );
  `;

  const createChatSessionsTable = `
    CREATE TABLE IF NOT EXISTS chat_sessions (
      session_id VARCHAR(50) PRIMARY KEY,
      user_id VARCHAR(50),
      query TEXT,
      response TEXT,
      query_timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `;

  try {
    await redshiftPool.query(createTransactionsTable);
    await redshiftPool.query(createChatSessionsTable);
    console.log('✅ Redshift tables created successfully');
  } catch (error) {
    console.error('❌ Error creating Redshift tables:', error);
  }
};

module.exports = { redshiftPool, createTables };
