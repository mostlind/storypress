locals {
  required_apis = toset([
    "artifactregistry.googleapis.com",
    "cloudbuild.googleapis.com",
    "iam.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
  ])

  secret_keys = toset([
    "SUPABASE_SERVICE_ROLE_KEY",
    "GOOGLE_AI_API_KEY",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "LULU_CLIENT_KEY",
    "LULU_CLIENT_SECRET",
  ])

  # Flatten (env, secret_key) pairs so each environment gets isolated Secret Manager entries
  env_secrets = merge([
    for env_name, _ in var.environments : {
      for key in local.secret_keys :
      "${env_name}:${key}" => {
        env       = env_name
        key       = key
        secret_id = "fablebound-${env_name}-${lower(replace(key, "_", "-"))}"
      }
    }
  ]...)

  env_supabase_url = {
    for env_name, cfg in var.environments : env_name => (
      cfg.supabase != null
      ? "https://${supabase_project.this[env_name].id}.supabase.co"
      : cfg.next_public_supabase_url
    )
  }

  env_supabase_anon_key = {
    for env_name, cfg in var.environments : env_name => (
      cfg.supabase != null
      ? nonsensitive(data.supabase_apikeys.this[env_name].anon_key)
      : cfg.next_public_supabase_anon_key
    )
  }
}

# --- Enable required GCP APIs ---

resource "google_project_service" "apis" {
  for_each           = local.required_apis
  service            = each.value
  disable_on_destroy = false
}

# --- Artifact Registry ---

resource "google_artifact_registry_repository" "docker" {
  location      = var.region
  repository_id = var.repository_name
  format        = "DOCKER"
  description   = "Fablebound container images"

  depends_on = [google_project_service.apis]
}

# --- Cloud Run Runtime Service Account ---

resource "google_service_account" "cloud_run" {
  account_id   = "fablebound-run"
  display_name = "Fablebound Cloud Run Runtime"

  depends_on = [google_project_service.apis]
}

# --- Secret Manager (secret shells; populate values via gcloud or console) ---

resource "google_secret_manager_secret" "app" {
  for_each  = local.env_secrets
  secret_id = each.value.secret_id

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_iam_member" "cloud_run_accessor" {
  for_each  = google_secret_manager_secret.app
  secret_id = each.value.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.cloud_run.email}"
}

# --- Cloud Run Services ---

resource "google_cloud_run_v2_service" "app" {
  for_each = var.environments

  name     = each.value.service_name
  location = var.region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    service_account = google_service_account.cloud_run.email

    scaling {
      min_instance_count = each.value.min_instances
      max_instance_count = each.value.max_instances
    }

    containers {
      image = var.initial_image

      ports {
        container_port = 3000
      }

      resources {
        limits = {
          cpu    = each.value.cpu
          memory = each.value.memory
        }
        # Keep CPU allocated so embedded Redis + BullMQ worker can finish jobs
        cpu_idle = false
      }

      env {
        name  = "NEXT_PUBLIC_SUPABASE_URL"
        value = local.env_supabase_url[each.key]
      }
      env {
        name  = "NEXT_PUBLIC_SUPABASE_ANON_KEY"
        value = local.env_supabase_anon_key[each.key]
      }
      env {
        name  = "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"
        value = each.value.next_public_stripe_publishable_key
      }
      env {
        name  = "LULU_API_BASE"
        value = each.value.lulu_api_base
      }

      dynamic "env" {
        for_each = local.secret_keys
        content {
          name = env.value
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.app["${each.key}:${env.value}"].secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  # Cloud Build updates the container image on every deploy
  lifecycle {
    ignore_changes = [
      template[0].containers[0].image,
      client,
      client_version,
    ]
  }

  depends_on = [
    google_project_service.apis,
    google_secret_manager_secret_iam_member.cloud_run_accessor,
    google_secret_manager_secret_version.supabase_service_role_key,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "public_invoker" {
  for_each = google_cloud_run_v2_service.app

  name     = each.value.name
  location = each.value.location
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# --- Cloud Build Service Account & IAM ---

resource "google_service_account" "cloudbuild" {
  account_id   = "fablebound-build"
  display_name = "Fablebound Cloud Build"

  depends_on = [google_project_service.apis]
}

resource "google_project_iam_member" "cloudbuild_roles" {
  for_each = toset([
    "roles/run.admin",
    "roles/iam.serviceAccountUser",
    "roles/artifactregistry.writer",
    "roles/logging.logWriter",
  ])

  project = var.project_id
  role    = each.value
  member  = "serviceAccount:${google_service_account.cloudbuild.email}"

  depends_on = [google_project_service.apis]
}

# --- Cloud Build Triggers ---

resource "google_cloudbuild_trigger" "deploy" {
  for_each = var.environments

  name = "deploy-${each.value.service_name}"
  # 1st-gen GitHub App connections live in "global" (the build still pushes/deploys to var.region)
  location        = "global"
  description     = "Build and deploy ${each.value.service_name} from ${var.github_owner}/${var.github_repo}"
  filename        = "cloudbuild.yaml"
  service_account = google_service_account.cloudbuild.id

  github {
    owner = var.github_owner
    name  = var.github_repo
    push {
      branch = each.value.branch_pattern
      tag    = each.value.tag_pattern
    }
  }

  substitutions = {
    _REGION                             = var.region
    _REPOSITORY                         = var.repository_name
    _IMAGE_NAME                         = var.image_name
    _SERVICE_NAME                       = each.value.service_name
    _NEXT_PUBLIC_SUPABASE_URL           = local.env_supabase_url[each.key]
    _NEXT_PUBLIC_SUPABASE_ANON_KEY      = local.env_supabase_anon_key[each.key]
    _NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = each.value.next_public_stripe_publishable_key
  }

  depends_on = [
    google_project_service.apis,
    google_project_iam_member.cloudbuild_roles,
  ]
}
