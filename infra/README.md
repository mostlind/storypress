# Fablebound Infrastructure (Terraform)

Manages GCP infrastructure for Fablebound:

- Required GCP APIs
- Artifact Registry (`fablebound`)
- Secret Manager secret shells per environment (`fablebound-<env>-*`)
- Cloud Run v2 services (`cpu_idle = false` for embedded Redis + BullMQ worker)
- Cloud Build triggers pointing to `/cloudbuild.yaml` with `NEXT_PUBLIC_*` build substitutions
- IAM bindings for Cloud Run and Cloud Build

## First-Time Setup

1. Authenticate with GCP:

   ```bash
   gcloud auth application-default login
   gcloud config set project storypress-493121
   ```

2. Create your local tfvars file (gitignored):

   ```bash
   cd infra
   cp terraform.tfvars.example terraform.tfvars
   # Fill in your NEXT_PUBLIC_* values and service_name(s)
   ```

3. Initialize Terraform:

   ```bash
   terraform init
   ```

4. Create the secret shells first (so you can add values before Cloud Run mounts `latest`):

   ```bash
   terraform apply -target=google_secret_manager_secret.app
   ```

5. Populate each secret value (replace `dev` with your env name):

   ```bash
   for key in supabase-service-role-key google-ai-api-key stripe-secret-key stripe-webhook-secret lulu-client-key lulu-client-secret; do
     printf "Enter fablebound-dev-%s: " "$key"
     read -rs val && echo
     printf "%s" "$val" | gcloud secrets versions add "fablebound-dev-$key" --data-file=-
   done
   ```

6. Apply the full configuration:

   ```bash
   terraform plan
   terraform apply
   ```

   Cloud Run starts with a placeholder container (`us-docker.pkg.dev/cloudrun/container/hello`). Trigger a build (or push to `main`) and Cloud Build will build and deploy the real `fablebound` image.

## Supabase (Optional per Environment)

Any environment with a `supabase = { ... }` block in `terraform.tfvars` is automatically provisioned via the `supabase/supabase` provider (`supabase.tf`):

- Creates the Supabase project with a generated 32-char DB password (stored in Secret Manager as `fablebound-<env>-supabase-db-password`).
- Configures API schemas and enables anonymous sign-ins (`external_anonymous_users_enabled = true`).
- Wires `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` into Cloud Run and Cloud Build, and writes `SUPABASE_SERVICE_ROLE_KEY` into Secret Manager automatically (so you only need to populate the remaining 5 secrets manually).

1. Create a Supabase Personal Access Token at **Account → Access Tokens** and export it:
   ```bash
   export SUPABASE_ACCESS_TOKEN="sbp_..."
   ```
2. Set `supabase_organization_id` and uncomment the `prod` block in `terraform.tfvars`, then re-run `terraform init -upgrade` and `terraform apply`.
3. Push SQL migrations (including storage buckets) once the project is created:
   ```bash
   cd ..
   terraform -chdir=infra output supabase_project_refs
   npx supabase link --project-ref <prod-project-ref>
   npx supabase db push
   ```
   *(Retrieve the generated DB password with `gcloud secrets versions access latest --secret=fablebound-prod-supabase-db-password`.)*

## Notes

- **Remote state**: Create a GCS bucket (e.g. `gcloud storage buckets create gs://storypress-493121-fablebound-tfstate --location=us-central1 --uniform-bucket-level-access`), then uncomment the `backend "gcs"` block in `versions.tf` and run `terraform init -migrate-state`.
- **GitHub connection**: Cloud Build requires the `mostlind/storypress` GitHub App connection to be authorized once in the GCP Console (Cloud Build → Repositories).
- **Image deploys**: `google_cloud_run_v2_service` ignores `image` changes so `terraform apply` won't overwrite images deployed by `cloudbuild.yaml`.
