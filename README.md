# ClearCore

**A Virtual CFO application for transaction categorization and financial analysis.**

ClearCore combines financial-data processing, retrieval-augmented generation (RAG), and visual analytics. During my internship, I built the application and integrated AWS services for hosting, storage, retrieval, model inference, and reporting.

Developed by **Sandeep Kalari** during an **eight-week internship at TechAbstractor LLC, Summer 2025**.

[Overview](#overview) · [AWS architecture](#aws-architecture) · [Implementation](#implementation) · [Cloud workflow](docs/AWS-ARCHITECTURE.md) · [Project status](#project-status)

## Overview

The application was designed around four tasks:

- **Prepare financial data:** accept CSV uploads, parse transaction fields, and track processing status.
- **Categorize transactions:** generate structured categories using a language model, with response validation, retries, and rule-based fallbacks.
- **Answer financial questions:** retrieve relevant content through OpenSearch and supply it to Claude through Bedrock.
- **Present financial information:** provide generated explanations and automate financial visualizations using QuickSight.

I built the base application from scratch and connected the frontend, backend, authentication, data processing, retrieval, and model services. My work included deploying the application on EC2, configuring AWS access through IAM, integrating S3 and OpenSearch, and using Bedrock and QuickSight for responses and visualizations. I tested the system with data available during the internship and handed the product and repository over to TechAbstractor.

## AWS architecture

| Service | Role in the internship application |
| --- | --- |
| Amazon EC2 | Hosted the application and backend services |
| AWS IAM | Managed permissions for application access to AWS resources |
| Amazon S3 | Stored files used by the processing and retrieval workflows |
| Amazon OpenSearch | Indexed content embeddings and retrieved chunks relevant to a user's question |
| Amazon Bedrock | Provided access to Claude for responses using retrieved context |
| Amazon QuickSight | Supported automated financial visualizations for users |
| Amazon Redshift | Stored structured transaction records for analysis |

The retrieval workflow divided source content into chunks, generated embeddings, and indexed them in OpenSearch. At query time, relevant chunks were retrieved and included with the user's question in the request to Claude. QuickSight supplied the visual reporting component.

[Read the AWS architecture and workflow](docs/AWS-ARCHITECTURE.md).

## Repository guide

This repository preserves a partial base-version code snapshot. The cloud architecture above documents my internship implementation; the snapshot does not include every cloud integration or the company's deployment configuration.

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

The internship system used a RAG workflow with OpenSearch to retrieve relevant content for Claude. The preserved `chat-routes.js` contains an earlier, simpler path that selects recent transactions from Redshift. It demonstrates the Bedrock invocation and chat persistence, but does not contain the complete OpenSearch retrieval implementation.

### Application workflow

Auth0 provides sign-in through OpenID Connect. Express routes handle uploads, processing requests, and downloads, with user ownership checks on those operations. MongoDB records upload state so the interface can show pending, processing, completed, and error states.

**Stack:** Node.js, Express, Python, HTML/CSS/JavaScript, Auth0, MongoDB, EC2, IAM, S3, OpenSearch, Bedrock, QuickSight, Redshift, and Hugging Face APIs.

## Project status

This repository records the base application developed during the internship. TechAbstractor owns the product and manages subsequent development; I do not have access to later versions.

Testing was performed during the internship. The underlying test records were not retained, so this page does not present the historical measurements as reproducible benchmarks.

The work used company-managed AWS infrastructure. This documentation includes only service-level descriptions and omits account identifiers, resource addresses, credentials, and company deployment configuration.
