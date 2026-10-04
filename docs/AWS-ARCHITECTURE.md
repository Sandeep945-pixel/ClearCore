# AWS architecture

[Back to ClearCore](../README.md)

This document describes the cloud application I developed during my eight-week Summer 2025 internship at TechAbstractor. It records the service roles and workflows from that work. The public repository contains a partial base-version snapshot; company account configuration and later product versions are not included.

## Application hosting and access

I used an EC2 instance to host the application and IAM to configure its access to AWS services. The application backend connected the upload, processing, retrieval, model-inference, and reporting workflows.

Auth0 handled application sign-in. IAM handled permissions for AWS resources. These are separate responsibilities: identifying an application user and authorizing access to cloud services.

## Ingestion and retrieval

S3 stored the source files used by the system. The retrieval workflow split source content into chunks, generated embeddings, and indexed the content in OpenSearch. A user question was used to retrieve relevant chunks, which were included as context in the request to Claude through Bedrock.

```mermaid
flowchart TD
    S["Source files in S3"] --> C["Chunking and embedding"]
    C --> O["OpenSearch index"]
    U["User question"] --> A["Application on EC2"]
    A --> Q["Query embedding and retrieval"]
    Q --> O
    O --> R["Retrieved context"]
    R --> B["Claude through Bedrock"]
    A -->|"Question"| B
    B --> F["Answer returned to the user"]
```

*Logical retrieval workflow reconstructed from the internship implementation. Company resource names and deployment topology are omitted.*

The embedding step represents source content for search. Claude uses the retrieved text to generate a response. These are distinct model responsibilities; this document does not identify Claude as the embedding model.

## Financial processing and visualizations

The application also processed financial CSV exports into categorized transaction records. Qwen classification components handled category generation, and Redshift integration supported structured financial storage.

I used QuickSight to automate financial visualizations for users, alongside the assistant's written explanations. This connected financial analysis to both conversational responses and visual reporting.

## Service responsibilities

| Service | What I used it for |
| --- | --- |
| EC2 | Application hosting and backend execution |
| IAM | Permissions for access to AWS services and resources |
| S3 | Storage for files used in processing and retrieval |
| OpenSearch | Embedding-based indexing and relevant-content retrieval |
| Bedrock | Claude model invocation using the user's question and retrieved context |
| QuickSight | Automated financial visualizations |
| Redshift | Structured transaction and chat storage represented in the base code |

## Engineering contribution

My responsibility covered the application and its cloud integrations: connecting file ingestion to processing, preparing content for retrieval, assembling model context, presenting responses and visualizations, and deploying the application in the company's AWS environment.

The work involved both application development and service integration. I connected the interface and backend to storage, search, model inference, and reporting, tested the system with the data available during the internship, and handed the implementation over to the company.

## Handoff and documentation scope

TechAbstractor owns the product and the AWS account used for the work. My contribution described here ends at the internship handoff. I do not have access to subsequent product versions.

The repository retains upload and authentication code, classification components, Redshift integration, and a Bedrock chat path. It does not include the complete EC2/IAM configuration, OpenSearch indexing pipeline, or QuickSight integration. The diagram documents the logical workflow. Exact embedding settings, managed-service choices, and dashboard configuration are not specified in the retained materials.

Account IDs, ARNs, bucket names, hostnames, endpoints, credentials, IAM policies, and company data are excluded from this document.

## Service references

These references explain the underlying AWS capabilities; they are not records of the company's deployment.

- [Amazon OpenSearch vector search](https://docs.aws.amazon.com/opensearch-service/latest/developerguide/vector-search.html)
- [Amazon Bedrock RAG concepts](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base.html)
- [Amazon QuickSight application integration](https://docs.aws.amazon.com/quicksight/latest/user/embedding-overview.html)
