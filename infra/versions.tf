terraform {
  required_version = ">= 1.6.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
    supabase = {
      source  = "supabase/supabase"
      version = "~> 1.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Uncomment after creating a GCS bucket for remote state:
  backend "gcs" {
    bucket = "storypress-493121-fablebound-tfstate"
    prefix = "terraform/state"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# Reads SUPABASE_ACCESS_TOKEN from the environment (https://supabase.com/dashboard/account/tokens).
provider "supabase" {}
