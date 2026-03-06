variable "aws_region" {
  description = "AWS region for S3 bucket"
  type        = string
  default     = "us-west-2"
}

variable "bucket_name" {
  description = "S3 bucket name (must be globally unique)"
  type        = string
  default     = "lidar-explorer-enbay1"
}

variable "tags" {
  description = "Common tags for all resources"
  type        = map(string)
  default = {
    Project   = "lidar-explorer"
    ManagedBy = "terraform"
  }
}
