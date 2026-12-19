locals {
  # Only environments with a `supabase = { ... }` block are managed by Terraform.
  # Existing manually-created projects (e.g. dev) can omit it and keep using
  # `next_public_supabase_url` / `next_public_supabase_anon_key` until imported.
  managed_supabase_envs = {
    for env_name, cfg in var.environments : env_name => cfg.supabase
    if cfg.supabase != null
  }
}

resource "random_password" "supabase_db" {
  for_each = local.managed_supabase_envs

  length  = 32
  special = false # avoids URL-encoding issues in Postgres connection strings
}

resource "supabase_project" "this" {
  for_each = local.managed_supabase_envs

  organization_id   = var.supabase_organization_id
  name              = each.value.project_name
  database_password = random_password.supabase_db[each.key].result
  region            = each.value.region
  instance_size     = each.value.instance_size

  lifecycle {
    ignore_changes = [database_password]
    # Once prod holds real customer data, consider setting:
    # prevent_destroy = true
  }
}

resource "supabase_settings" "this" {
  for_each = local.managed_supabase_envs

  project_ref = supabase_project.this[each.key].id

  api = jsonencode({
    db_schema            = "public,storage,graphql_public"
    db_extra_search_path = "public,extensions"
    max_rows             = 1000
  })

  auth = jsonencode({
    site_url                         = each.value.site_url
    external_anonymous_users_enabled = true
    mailer_autoconfirm               = false
  })
}

data "supabase_apikeys" "this" {
  for_each = local.managed_supabase_envs

  project_ref = supabase_project.this[each.key].id
}

# Automatically populate the Cloud Run service-role secret for Terraform-managed projects
resource "google_secret_manager_secret_version" "supabase_service_role_key" {
  for_each = local.managed_supabase_envs

  secret      = google_secret_manager_secret.app["${each.key}:SUPABASE_SERVICE_ROLE_KEY"].id
  secret_data = data.supabase_apikeys.this[each.key].service_role_key
}

# Persist the generated DB password in Secret Manager (useful for `supabase link` / `db push`)
resource "google_secret_manager_secret" "supabase_db_password" {
  for_each = local.managed_supabase_envs

  secret_id = "fablebound-${each.key}-supabase-db-password"

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "supabase_db_password" {
  for_each = local.managed_supabase_envs

  secret      = google_secret_manager_secret.supabase_db_password[each.key].id
  secret_data = random_password.supabase_db[each.key].result
}
