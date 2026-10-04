# ClearCore

**A Virtual CFO application for transaction categorization and financial analysis.**

ClearCore processes financial CSV exports and uses transaction records to provide context for a conversational assistant. The base application includes a browser interface, authenticated uploads, Qwen-based classification, and Claude integration through AWS Bedrock.

Developed by **Sandeep Kalari** during an **eight-week internship at TechAbstractor LLC, Summer 2025**.

[Overview](#overview) · [Architecture](#architecture) · [Implementation](#implementation) · [Project status](#project-status)

## Overview

The application was designed around three tasks:

- **Prepare financial data:** accept CSV uploads, parse transaction fields, and track processing status.
- **Categorize transactions:** generate structured categories using a language model, with response validation, retries, and rule-based fallbacks.
- **Support financial questions:** retrieve recent transaction records and include them in requests to a financial assistant.

I built the base application from scratch, covering the frontend, backend, authentication, data processing, database integration, and model calls. I tested it with data available during the internship and handed the product and repository over to TechAbstractor.

## Architecture

The application separates user and upload state from financial records. MongoDB stores application state; Redshift stores transactions and chat sessions. Classification and conversation use separate model integrations.

| Component | Responsibility | Source |
| --- | --- | --- |
| Web interface | CSV selection, upload history, processing status, and result downloads | [`public/`](public/) |
| Application server | Express routes, Auth0 sign-in, uploads, and ownership checks on processing and download requests | [`app.js`](app.js) |
| Application state | MongoDB schemas for users, uploads, status, and metadata | [`models/`](models/) |
| Processing components | CSV parsing, Qwen requests, retries, fallback categorization, and S3/Redshift integration | [`processing/llm.js`](processing/llm.js) |
| Python classifier | Transaction classification, category taxonomy, and structured output | [`csv_analyzer.py`](csv_analyzer.py) |
| Financial storage | Redshift connection and transaction/chat table definitions | [`redshift-config.js`](redshift-config.js) |
| Financial assistant | Transaction-context retrieval, Claude requests through Bedrock, and chat persistence | [`chat-routes.js`](chat-routes.js) |

This table describes the components present in the base-version snapshot. The snapshot contains overlapping processing implementations and requires integration work before it can run as a standalone release.

## Implementation

### Transaction classification

The processing code maps CSV fields to transaction descriptions, amounts, and dates, then requests structured categories from a Qwen model. It parses model responses, retries unsuccessful requests, and provides rule-based categorization when those requests fail.

JavaScript and Python classification implementations are included. Their model settings differ, so the repository documents Qwen integration without prescribing one configuration as the final company deployment.

### Financial chat

The chat component retrieves recent transactions associated with a user and supplies a subset to Claude on AWS Bedrock. In this version, retrieval uses user identity and transaction recency. The application also includes storage for questions and generated responses.

### Application workflow

Auth0 provides sign-in through OpenID Connect. Express routes handle uploads, processing requests, and downloads, with user ownership checks on those operations. MongoDB records upload state so the interface can show pending, processing, completed, and error states.

**Stack:** Node.js, Express, Python, HTML/CSS/JavaScript, Auth0, MongoDB, Amazon S3, Amazon Redshift, AWS Bedrock, and Hugging Face APIs.

## Project status

This repository records the base application developed during the internship. TechAbstractor owns the product and manages subsequent development; I do not have access to later versions.

Testing was performed during the internship. The underlying test records were not retained, so this page does not present the historical measurements as reproducible benchmarks.

The work used company-managed AWS infrastructure. This documentation includes only service-level descriptions and omits account identifiers, resource addresses, credentials, and company deployment configuration.
