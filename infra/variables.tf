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

variable "supabase_organization_id" {
  description = "Supabase organization slug/ID (from dashboard URL). Required when any environment sets `supabase`."
  type        = string
  default     = null
}

variable "environments" {
  description = "Per-environment Cloud Run, Cloud Build, and optional Supabase configuration"
  type = map(object({
    service_name                       = string
    branch_pattern                     = optional(string, null)
    tag_pattern                        = optional(string, null)
    next_public_supabase_url           = optional(string, null)
    next_public_supabase_anon_key      = optional(string, null)
    next_public_stripe_publishable_key = string
    lulu_api_base                      = string
    min_instances                      = optional(number, 0)
    max_instances                      = optional(number, 1)
    cpu                                = optional(string, "2")
    memory                             = optional(string, "2Gi")
    supabase = optional(object({
      project_name  = string
      region        = optional(string, "us-east-1")
      instance_size = optional(string, "micro")
      site_url      = optional(string, "http://localhost:3000")
    }), null)
  }))

  validation {
    condition = alltrue([
      for _, cfg in var.environments :
      (cfg.branch_pattern != null) != (cfg.tag_pattern != null)
    ])
    error_message = "Each environment must set exactly one of `branch_pattern` or `tag_pattern`."
  }

  validation {
    condition = alltrue([
      for _, cfg in var.environments :
      cfg.supabase != null || (cfg.next_public_supabase_url != null && cfg.next_public_supabase_anon_key != null)
    ])
    error_message = "Each environment must either set a `supabase` block or provide both `next_public_supabase_url` and `next_public_supabase_anon_key`."
  }
}
