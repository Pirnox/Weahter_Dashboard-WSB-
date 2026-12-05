#!/usr/bin/env bash
# Wdraza frontend: generuje config.js z outputu ApiUrl, synchronizuje S3, invaliduje CloudFront.
# Uzycie: scripts/deploy-frontend.sh [nazwa-stacka]   (domyslnie weather-dashboard)
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash: nie zamieniaj "/*" na sciezke Windows
STACK="${1:-weather-dashboard}"
REGION="${AWS_REGION:-eu-central-1}"
# pwd -W (Git Bash) daje sciezke C:/... zrozumiala dla aws.exe; na Linux/macOS zwykle pwd
DIR="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))/frontend"

out() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

API_URL="$(out ApiUrl)"
BUCKET="$(out FrontendBucketName)"
DIST_ID="$(out DistributionId)"
FRONTEND_URL="$(out FrontendUrl)"

printf 'window.APP_CONFIG = {\n  apiUrl: "%s",\n};\n' "$API_URL" > "$DIR/config.js"
echo "config.js -> $API_URL"

# HTML i config.js bez cache (zmiany widoczne od razu), reszta z cache CloudFront
aws s3 sync "$DIR" "s3://$BUCKET" --region "$REGION" --delete \
  --exclude "config.example.js" --exclude "*.html" --exclude "config.js"
aws s3 cp "$DIR/index.html" "s3://$BUCKET/index.html" --region "$REGION" \
  --cache-control "no-cache" --content-type "text/html; charset=utf-8"
aws s3 cp "$DIR/config.js" "s3://$BUCKET/config.js" --region "$REGION" \
  --cache-control "no-cache" --content-type "application/javascript; charset=utf-8"

aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/*" \
  --query "Invalidation.Id" --output text
echo "Gotowe: $FRONTEND_URL"
