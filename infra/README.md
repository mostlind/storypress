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

## Notes

- **Remote state**: Create a GCS bucket (e.g. `gcloud storage buckets create gs://storypress-493121-fablebound-tfstate --location=us-central1 --uniform-bucket-level-access`), then uncomment the `backend "gcs"` block in `versions.tf` and run `terraform init -migrate-state`.
- **GitHub connection**: Cloud Build requires the `mostlind/storypress` GitHub App connection to be authorized once in the GCP Console (Cloud Build → Repositories).
- **Image deploys**: `google_cloud_run_v2_service` ignores `image` changes so `terraform apply` won't overwrite images deployed by `cloudbuild.yaml`.
