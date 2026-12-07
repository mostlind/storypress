variable "project_id" {
  description = "GCP project ID"
  type        = string
  default     = "storypress-493121"
}

variable "region" {
  description = "GCP region for Artifact Registry, Cloud Run, and Cloud Build"
  type        = string
  default     = "us-central1"
}

variable "repository_name" {
  description = "Artifact Registry Docker repository ID"
  type        = string
  default     = "fablebound"
}

variable "image_name" {
  description = "Container image name"
  type        = string
  default     = "fablebound"
}

variable "github_owner" {
  description = "GitHub repository owner (connected via Cloud Build)"
  type        = string
  default     = "mostlind"
}

variable "github_repo" {
  description = "GitHub repository name"
  type        = string
  default     = "storypress"
}

variable "initial_image" {
  description = "Bootstrap image for initial Cloud Run creation (subsequent deploys are managed by Cloud Build)"
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "environments" {
  description = "Per-environment Cloud Run and Cloud Build configuration"
  type = map(object({
    service_name                       = string
    branch_pattern                     = string
    next_public_supabase_url           = string
    next_public_supabase_anon_key      = string
    next_public_stripe_publishable_key = string
    lulu_api_base                      = string
    min_instances                      = optional(number, 0)
    max_instances                      = optional(number, 1)
    cpu                                = optional(string, "2")
    memory                             = optional(string, "2Gi")
  }))
}
