#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
SITE_DIR="$PROJECT_DIR/site"

cd "$PROJECT_DIR/terraform"
BUCKET=$(terraform output -raw s3_bucket)
DIST_ID=$(terraform output -raw distribution_id)

echo "Deploying to s3://$BUCKET ..."

# Sync assets with long cache
aws s3 sync "$SITE_DIR" "s3://$BUCKET" \
  --delete \
  --cache-control "public, max-age=86400" \
  --exclude "*.html" --exclude "ads.txt"

# HTML and ads.txt with shorter cache
aws s3 sync "$SITE_DIR" "s3://$BUCKET" \
  --cache-control "public, max-age=3600" \
  --exclude "*" --include "*.html" --include "ads.txt"

echo "Invalidating CloudFront cache..."
aws cloudfront create-invalidation \
  --distribution-id "$DIST_ID" \
  --paths "/*" \
  --query 'Invalidation.Id' \
  --output text

echo "Done! Site live at: $(terraform output -raw cloudfront_url)"
