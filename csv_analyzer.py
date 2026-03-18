#!/usr/bin/env python3
"""
Financial Transaction Classifier for Web Integration
Fixed version with clean JSON output and better error handling
"""

import pandas as pd
import numpy as np
import requests
import json
import sys
import os
import re
import time
from typing import Dict, List, Any
from datetime import datetime

class FinancialClassifier:
    """A financial transaction classifier using Hugging Face API"""
    
    def __init__(self, hf_api_key):
        """Initialize with Hugging Face API key"""
        self.hf_api_key = hf_api_key
        self.api_url = "https://api-inference.huggingface.co/models/Qwen/Qwen3-0.6B"
        self.headers = {"Authorization": f"Bearer {hf_api_key}"}
        
        # Initialize taxonomy
        self.taxonomy = {
            "Income": {},
            "Expense": {}
        }
        
        # Cache for processed transactions
        self.cache = {}
        
        # Counters
        self.processed_count = 0
        self.total_transactions = 0
        
        # Track unique values
        self.unique_accounts = set()
        self.unique_categories = set()
    
    def _create_classification_prompt(self, transaction):
        """Create a prompt for financial classification"""
        # Extract transaction details
        fields_text = ""
        for key, value in transaction.items():
            if pd.notna(value) and str(value).strip():
                fields_text += f"- {key}: {value}\n"
        
        # Determine transaction type from amount
        transaction_type = "UNKNOWN"
        amount = 0
        
        if "Amount" in transaction and pd.notna(transaction["Amount"]):
            try:
                amount = float(transaction["Amount"])
                transaction_type = "INCOME" if amount > 0 else "EXPENSE"
            except (ValueError, TypeError):
                pass
        elif "Income/Expence" in transaction and pd.notna(transaction["Income/Expence"]):
            try:
                amount = float(transaction["Income/Expence"])
                transaction_type = "INCOME" if amount > 0 else "EXPENSE"
            except (ValueError, TypeError):
                pass
        elif "Debit" in transaction and "Credit" in transaction:
            try:
                debit = float(transaction["Debit"]) if pd.notna(transaction["Debit"]) else 0
                credit = float(transaction["Credit"]) if pd.notna(transaction["Credit"]) else 0
                
                if debit > 0 and credit == 0:
                    amount = -debit  # Debit is expense
                    transaction_type = "EXPENSE"
                elif credit > 0 and debit == 0:
                    amount = credit  # Credit is income
                    transaction_type = "INCOME"
                else:
                    amount = credit - debit
                    transaction_type = "INCOME" if amount > 0 else "EXPENSE"
            except (ValueError, TypeError):
                pass
        
        # Create structured prompt
        prompt = f"""Classify this financial transaction:

Transaction Details:
{fields_text}

Respond with:
Category: [MainCategory:SubCategory]
Account: [Company name]
Tags: [tag1, tag2, tag3]
Description: [brief description]
Confidence: [0-100]
"""
        return prompt
    
    def _call_huggingface_api(self, prompt, max_retries=2):
        """Call Hugging Face API with retry logic"""
        for attempt in range(max_retries):
            try:
                response = requests.post(
                    self.api_url,
                    headers=self.headers,
                    json={
                        "inputs": prompt,
                        "parameters": {
                            "max_length": 150,
                            "temperature": 0.7,
                            "do_sample": True
                        }
                    },
                    timeout=15
                )
                
                if response.status_code == 200:
                    result = response.json()
                    if isinstance(result, list) and len(result) > 0:
                        return result[0].get('generated_text', '')
                    return str(result)
                else:
                    # Send API errors to stderr, not stdout
                    print(f"API Error {response.status_code}: {response.text}", file=sys.stderr)
                    if attempt < max_retries - 1:
                        time.sleep(1)  # Shorter wait
                        continue
                    
            except Exception as e:
                print(f"API call failed (attempt {attempt + 1}): {e}", file=sys.stderr)
                if attempt < max_retries - 1:
                    time.sleep(1)
                    continue
        
        return None
    
    def _parse_classification_response(self, response, transaction):
        """Parse the API response into structured data"""
        result = {
            "category_path": "",
            "account_name": "",
            "tags": [],
            "short_description": "",
            "confidence": 50,
            "transaction_type": "UNKNOWN"
        }
        
        if not response:
            # Use intelligent rule-based fallback
            return self._intelligent_classification(transaction)
        
        try:
            lines = response.strip().split('\n')
            for line in lines:
                line = line.strip()
                if line.startswith("Category:"):
                    result["category_path"] = line.replace("Category:", "").strip()
                elif line.startswith("Account:"):
                    result["account_name"] = line.replace("Account:", "").strip()
                elif line.startswith("Tags:"):
                    tags_str = line.replace("Tags:", "").strip()
                    result["tags"] = [tag.strip() for tag in tags_str.split(",") if tag.strip()]
                elif line.startswith("Description:"):
                    result["short_description"] = line.replace("Description:", "").strip()
                elif line.startswith("Confidence:"):
                    conf_str = line.replace("Confidence:", "").strip()
                    match = re.search(r'(\d+)', conf_str)
                    if match:
                        result["confidence"] = int(match.group(1))
        except Exception as e:
            print(f"Error parsing response: {e}", file=sys.stderr)
            return self._intelligent_classification(transaction)
        
        # Determine transaction type from amount
        amount = self._get_transaction_amount(transaction)
        if amount > 0:
            result["transaction_type"] = "INCOME"
        elif amount < 0:
            result["transaction_type"] = "EXPENSE"
        else:
            result["transaction_type"] = "UNKNOWN"
        
        # Fill in missing fields
        if not result["category_path"]:
            if result["transaction_type"] == "INCOME":
                result["category_path"] = "Income:GeneralIncome"
            elif result["transaction_type"] == "EXPENSE":
                result["category_path"] = "Expense:GeneralExpense"
            else:
                result["category_path"] = "Other:Uncategorized"
        
        if not result["account_name"]:
            result["account_name"] = self._extract_account_name(transaction)
        
        if not result["tags"]:
            result["tags"] = self._generate_tags(transaction, result["transaction_type"])
        
        if not result["short_description"]:
            result["short_description"] = self._generate_description(transaction, result["transaction_type"])
        
        # Update taxonomy
        self._update_taxonomy(result["category_path"])
        
        return result
    
    def _intelligent_classification(self, transaction):
        """Intelligent rule-based classification when API fails"""
        result = {
            "category_path": "",
            "account_name": "",
            "tags": [],
            "short_description": "",
            "confidence": 70,  # Higher confidence for rule-based
            "transaction_type": "UNKNOWN"
        }
        
        # Get transaction amount and determine type
        amount = self._get_transaction_amount(transaction)
        if amount > 0:
            result["transaction_type"] = "INCOME"
        elif amount < 0:
            result["transaction_type"] = "EXPENSE"
        else:
            result["transaction_type"] = "UNKNOWN"
        
        # Extract description for classification
        description = self._get_transaction_description(transaction).lower()
        
        # Intelligent categorization based on keywords
        if result["transaction_type"] == "EXPENSE":
            if any(word in description for word in ['uber', 'lyft', 'taxi', 'transport']):
                result["category_path"] = "Expense:Transportation:RideShare"
                result["confidence"] = 85
            elif any(word in description for word in ['restaurant', 'food', 'dining', 'cafe', 'starbucks']):
                result["category_path"] = "Expense:Food:Restaurant"
                result["confidence"] = 85
            elif any(word in description for word in ['gas', 'fuel', 'gasoline', 'petrol']):
                result["category_path"] = "Expense:Transportation:Fuel"
                result["confidence"] = 85
            elif any(word in description for word in ['office', 'supplies', 'equipment']):
                result["category_path"] = "Expense:Business:OfficeSupplies"
                result["confidence"] = 80
            elif any(word in description for word in ['software', 'subscription', 'saas']):
                result["category_path"] = "Expense:Business:Software"
                result["confidence"] = 80
            elif any(word in description for word in ['recurring', 'monthly', 'subscription']):
                result["category_path"] = "Expense:Subscriptions:Monthly"
                result["confidence"] = 75
            else:
                result["category_path"] = "Expense:GeneralExpense"
                result["confidence"] = 60
        
        elif result["transaction_type"] == "INCOME":
            if any(word in description for word in ['salary', 'payroll', 'wages']):
                result["category_path"] = "Income:Employment:Salary"
                result["confidence"] = 90
            elif any(word in description for word in ['invoice', 'payment', 'receivable']):
                result["category_path"] = "Income:Business:ClientPayment"
                result["confidence"] = 85
            elif any(word in description for word in ['deposit', 'direct dep']):
                result["category_path"] = "Income:Employment:DirectDeposit"
                result["confidence"] = 85
            else:
                result["category_path"] = "Income:GeneralIncome"
                result["confidence"] = 60
        else:
            result["category_path"] = "Other:Uncategorized"
            result["confidence"] = 30
        
        # Extract account name
        result["account_name"] = self._extract_account_name(transaction)
        
        # Generate tags
        result["tags"] = self._generate_tags(transaction, result["transaction_type"])
        
        # Generate description
        result["short_description"] = self._generate_description(transaction, result["transaction_type"])
        
        self._update_taxonomy(result["category_path"])
        return result
    
    def _get_transaction_amount(self, transaction):
        """Extract transaction amount from various possible columns"""
        # Try different column names
        for col in ["Amount", "Income/Expence", "income_expense", "amount"]:
            if col in transaction and pd.notna(transaction[col]):
                try:
                    return float(transaction[col])
                except (ValueError, TypeError):
                    continue
        
        # Try Debit/Credit columns
        if "Debit" in transaction and "Credit" in transaction:
            try:
                debit = float(transaction["Debit"]) if pd.notna(transaction["Debit"]) else 0
                credit = float(transaction["Credit"]) if pd.notna(transaction["Credit"]) else 0
                return credit - debit
            except (ValueError, TypeError):
                pass
        
        return 0
    
    def _get_transaction_description(self, transaction):
        """Extract transaction description from various possible columns"""
        for col in ["Expence Descriotion", "Description", "Memo", "Name", "description", "memo"]:
            if col in transaction and pd.notna(transaction[col]):
                return str(transaction[col])
        return "Unknown transaction"
    
    def _extract_account_name(self, transaction):
        """Extract meaningful account name from transaction"""
        description = self._get_transaction_description(transaction)
        
        # Try to extract company name from description
        words = description.split()
        if len(words) > 0:
            # Take first few meaningful words
            meaningful_words = [word for word in words[:3] if len(word) > 2 and not word.isdigit()]
            if meaningful_words:
                return ' '.join(meaningful_words[:2]).title()
        
        # Fallback to Name column if available
        if "Name" in transaction and pd.notna(transaction["Name"]):
            return str(transaction["Name"])
        
        return "Unknown"
    
    def _generate_tags(self, transaction, transaction_type):
        """Generate relevant tags for the transaction"""
        description = self._get_transaction_description(transaction).lower()
        tags = []
        
        # Add transaction type tag
        if transaction_type == "INCOME":
            tags.append("income")
        elif transaction_type == "EXPENSE":
            tags.append("expense")
        else:
            tags.append("other")
        
        # Add keyword-based tags
        if "recurring" in description:
            tags.append("recurring")
        if "payment" in description:
            tags.append("payment")
        if "subscription" in description:
            tags.append("subscription")
        if any(word in description for word in ['business', 'corp', 'llc', 'inc']):
            tags.append("business")
        if "automated" in description or "auto" in description:
            tags.append("automatic")
        
        # Ensure we have at least 3 tags
        while len(tags) < 3:
            if transaction_type == "INCOME":
                tags.extend(["revenue", "earnings"])
            elif transaction_type == "EXPENSE":
                tags.extend(["cost", "expenditure"])
            else:
                tags.extend(["uncategorized", "manual-review"])
        
        return tags[:5]  # Limit to 5 tags
    
    def _generate_description(self, transaction, transaction_type):
        """Generate a meaningful description"""
        desc = self._get_transaction_description(transaction)
        amount = abs(self._get_transaction_amount(transaction))
        
        if transaction_type == "INCOME":
            return f"Income: {desc[:50]}..."
        elif transaction_type == "EXPENSE":
            return f"Expense: {desc[:50]}..."
        else:
            return f"Transaction: {desc[:50]}..."
    
    def _update_taxonomy(self, category_path):
        """Update the taxonomy with new categories"""
        if not category_path or ':' not in category_path:
            return
        
        parts = category_path.split(':')
        if len(parts) < 2:
            return
        
        main = parts[0]
        if main not in self.taxonomy:
            self.taxonomy[main] = {}
        
        current = self.taxonomy[main]
        for part in parts[1:]:
            if part and part not in current:
                current[part] = {}
            if part:
                current = current[part]
    
    def categorize(self, transaction):
        """Categorize a single transaction"""
        # Create cache key
        cache_key_parts = []
        for field in ["Date", "Type", "Name", "Memo", "Amount", "Income/Expence", "Expence Descriotion"]:
            if field in transaction and pd.notna(transaction[field]):
                cache_key_parts.append(f"{field}:{transaction[field]}")
        
        cache_key = "||".join(cache_key_parts)
        
        # Check cache
        if cache_key in self.cache:
            return self.cache[cache_key]
        
        # Create prompt and get classification
        prompt = self._create_classification_prompt(transaction)
        
        # Try API classification first, fallback to intelligent rules
        api_response = self._call_huggingface_api(prompt)
        result = self._parse_classification_response(api_response, transaction)
        
        # Cache result
        self.cache[cache_key] = result
        
        # Update counters
        self.processed_count += 1
        
        # Track unique values
        if result["category_path"]:
            self.unique_categories.add(result["category_path"])
        if result["account_name"]:
            self.unique_accounts.add(result["account_name"])
        
        return result
    
    def process_dataset(self, df, max_rows=None):
        """Process the entire dataset"""
        if max_rows:
            df = df.head(max_rows)
        
        result_df = df.copy()
        transactions = df.to_dict("records")
        
        self.total_transactions = len(transactions)
        self.processed_count = 0
        
        # Send progress messages to stderr to keep stdout clean
        print(f"Processing {len(transactions)} transactions...", file=sys.stderr)
        
        # Process each transaction
        for i, transaction in enumerate(transactions):
            try:
                categorization = self.categorize(transaction)
                
                # Add results to DataFrame
                for field, value in categorization.items():
                    if field == "tags" and isinstance(value, list):
                        value = ", ".join(value)
                    result_df.loc[i, field] = value
                
                # Progress update (to stderr)
                if (i + 1) % 10 == 0:
                    progress = (i + 1) / len(transactions) * 100
                    print(f"Progress: {i + 1}/{len(transactions)} ({progress:.1f}%)", file=sys.stderr)
                
            except Exception as e:
                print(f"Error processing transaction {i + 1}: {e}", file=sys.stderr)
                # Add error values
                result_df.loc[i, 'transaction_type'] = "ERROR"
                result_df.loc[i, 'category_path'] = "Error:ProcessingFailed"
                result_df.loc[i, 'account_name'] = "Error"
                result_df.loc[i, 'tags'] = "error, processing-failed"
                result_df.loc[i, 'short_description'] = f"Processing error: {str(e)[:30]}"
                result_df.loc[i, 'confidence'] = 0
        
        return result_df
    
    def get_summary_stats(self, df):
        """Generate summary statistics"""
        stats = {
            "total_transactions": len(df),
            "unique_accounts": len(self.unique_accounts),
            "unique_categories": len(self.unique_categories),
            "avg_confidence": df['confidence'].mean() if 'confidence' in df.columns else 0,
            "transaction_types": {},
            "top_categories": {},
            "top_accounts": {}
        }
        
        # Transaction type distribution
        if 'transaction_type' in df.columns:
            stats["transaction_types"] = df['transaction_type'].value_counts().to_dict()
        
        # Top categories
        if 'category_path' in df.columns:
            stats["top_categories"] = df['category_path'].value_counts().head(10).to_dict()
        
        # Top accounts
        if 'account_name' in df.columns:
            stats["top_accounts"] = df['account_name'].value_counts().head(10).to_dict()
        
        return stats

def main():
    """Main function to process CSV file"""
    if len(sys.argv) != 3:
        print("Usage: python csv_analyzer.py <csv_file_path> <upload_id>", file=sys.stderr)
        sys.exit(1)
    
    csv_file_path = sys.argv[1]
    upload_id = sys.argv[2]
    
    # Get Hugging Face API key from environment
    hf_api_key = os.environ.get('HUGGINGFACE_API_KEY')
    if not hf_api_key:
        print("Error: HUGGINGFACE_API_KEY environment variable not set", file=sys.stderr)
        sys.exit(1)
    
    try:
        # Load CSV - send debug messages to stderr
        print(f"Loading CSV file: {csv_file_path}", file=sys.stderr)
        df = pd.read_csv(csv_file_path)
        
        # Handle NaN values
        df = df.fillna("")
        
        print(f"Loaded {len(df)} transactions", file=sys.stderr)
        print(f"Columns: {df.columns.tolist()}", file=sys.stderr)
        
        # Create classifier
        classifier = FinancialClassifier(hf_api_key)
        
        # Process dataset (limit to 100 rows for prototype)
        max_rows = min(100, len(df))
        results_df = classifier.process_dataset(df, max_rows=max_rows)
        
        # Get summary statistics
        summary_stats = classifier.get_summary_stats(results_df)
        
        # Prepare output
        output = {
            "upload_id": upload_id,
            "status": "completed",
            "total_rows": len(df),
            "processed_rows": len(results_df),
            "summary": summary_stats,
            "taxonomy": classifier.taxonomy,
            "sample_results": results_df.head(20).to_dict('records'),
            "download_ready": True
        }
        
        # Save full results to CSV
        results_path = f"results/result_{upload_id}.csv"
        os.makedirs("results", exist_ok=True)
        results_df.to_csv(results_path, index=False)
        
        # Output ONLY JSON to stdout (no other print statements)
        print(json.dumps(output))
        return 0
        
    except Exception as e:
        error_output = {
            "upload_id": upload_id,
            "status": "error",
            "error": str(e)
        }
        print(json.dumps(error_output), file=sys.stderr)
        return 1

if __name__ == "__main__":
    sys.exit(main())