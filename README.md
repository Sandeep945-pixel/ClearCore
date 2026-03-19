# Virtual CFO Platform

# 🧠 ClearCore — AI-Powered Financial Intelligence Platform

> **Built during internship at TechAbstractor, TX (Summer 2025)**
> Turn raw QuickBooks CSV exports into instant financial insights — no data analysts required.

---

## 💡 The Problem

CFOs and CEOs drown in spreadsheets. Every month, someone manually categorizes thousands of transactions, builds reports, and tries to spot anomalies. It takes days. It's error-prone. And by the time the report is ready, the data is already stale.

## 🚀 The Solution

ClearCore is a full-stack AI system that:

1. **Ingests** raw financial CSVs (QuickBooks exports)
2. **Classifies** every transaction into income/expense categories using LLMs
3. **Stores** structured results in AWS Redshift for analytics
4. **Chats** — a Virtual CFO powered by Claude 3.7 Sonnet that answers natural language questions about your finances

Upload a CSV. Get instant categorization. Ask "Who owes us the most?" and get an answer in seconds.

---

## 🏗️ Architecture
CSV Upload → Auth0 Authentication → S3 Storage
↓
Qwen 3 (HuggingFace API)
Transaction Classification
↓
AWS Redshift (Structured Storage)
↓
Claude 3.7 Sonnet (AWS Bedrock)
Virtual CFO Chat Interface

---

## 🔥 Key Features

- **AI Transaction Classification** — Qwen 3 model categorizes every transaction into a dynamic income/expense taxonomy. No manual annotation needed.
- **Virtual CFO Chat** — Ask questions in plain English. Claude queries Redshift, analyzes the data, and responds with financial insights and strategic recommendations.
- **Secure Multi-Tenant** — Auth0 authentication, per-user data isolation, role-based access.
- **Production AWS Pipeline** — S3 for file storage, Redshift for structured data, Bedrock for LLM inference. Auto-deployed via GitHub Actions to EC2.

---

## 📊 Results

| Metric | Value |
|--------|-------|
| Classification Accuracy | **92%** |
| Query Speed Improvement | **60% faster** than manual lookup |
| Manual Work Reduction | **75%** |
| Documents Processed | **10,000+** |

---

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| Backend | Node.js, Express |
| AI Classification | Qwen 3 (HuggingFace API) |
| AI Chat | Claude 3.7 Sonnet (AWS Bedrock) |
| Database | MongoDB (user data), AWS Redshift (financial data) |
| Storage | AWS S3 |
| Auth | Auth0 (OpenID Connect) |
| Frontend | HTML/CSS/JS |
| Deployment | GitHub Actions → AWS EC2 |

---

## 📁 Repo Structure
├── app.js                 # Main Express server + Auth0 + file upload
├── chat-routes.js         # Virtual CFO chat — Claude on Bedrock
├── csv_analyzer.py        # Financial transaction classifier — Qwen 3
├── redshift-config.js     # AWS Redshift connection
├── processing/
│   └── llm.js             # LLM processing pipeline — S3 → classify → Redshift
├── models/
│   ├── User.js            # User model (MongoDB)
│   └── Upload.js          # Upload tracking model
├── public/
│   ├── index.html         # Main dashboard UI
│   ├── profile.html       # User profile page
│   ├── script.js          # Frontend logic
│   └── styles.css         # Styling
└── requirements.txt       # Python dependencies

---

## 🔒 Security

All credentials managed through environment variables — no hardcoded keys, tokens, or passwords in the codebase. Auth0 handles authentication with OpenID Connect. Per-user data isolation ensures multi-tenant security.

