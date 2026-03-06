output "cloudfront_url" {
  value       = "https://${aws_cloudfront_distribution.site.domain_name}"
  description = "CloudFront distribution URL"
}

output "s3_bucket" {
  value       = aws_s3_bucket.site.bucket
  description = "S3 bucket name for deployment"
}

output "distribution_id" {
  value       = aws_cloudfront_distribution.site.id
  description = "CloudFront distribution ID (for cache invalidation)"
}
