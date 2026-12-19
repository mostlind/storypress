output "service_urls" {
  description = "Cloud Run service URLs by environment"
  value = {
    for env, svc in google_cloud_run_v2_service.app : env => svc.uri
  }
}

output "artifact_registry_url" {
  description = "Artifact Registry Docker repository URL"
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.docker.repository_id}"
}

output "secret_ids" {
  description = "Secret Manager secret IDs that need values populated"
  value       = sort([for s in google_secret_manager_secret.app : s.secret_id])
}

output "supabase_project_refs" {
  description = "Supabase project ref IDs for Terraform-managed environments"
  value = {
    for env, proj in supabase_project.this : env => proj.id
  }
}

output "supabase_urls" {
  description = "Supabase API URLs by environment"
  value       = local.env_supabase_url
}
