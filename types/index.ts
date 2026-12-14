export type ProjectStatus =
  | "draft"
  | "generating"
  | "ready"
  | "failed"
  | "ordered"
  | "printing"
  | "shipped";

export type OrderStatus =
  | "pending"
  | "paid"
  | "submitted_to_printer"
  | "printing"
  | "shipped"
  | "delivered"
  | "failed";

export interface Project {
  id: string;
  user_id: string;
  title: string;
  description: string;
  status: ProjectStatus;
  ebook_unlocked?: boolean;
  ebook_paid_cents?: number;
  ebook_stripe_payment_intent_id?: string | null;
  ebook_stripe_session_id?: string | null;
  contact_email?: string | null;
  regeneration_count?: number;
  regeneration_limit?: number;
  created_at: string;
  updated_at: string;
}

export interface Photo {
  id: string;
  project_id: string;
  storage_path: string;
  public_url: string;
  order: number;
  caption: string | null;
  created_at: string;
}

export interface StoryBeat {
  text: string;
  illustration?: string; // art-direction brief for the image model; absent on older books
  image_path: string | null; // storage path in "storybooks" bucket
}

export interface Character {
  id?: string;
  project_id?: string;
  name: string;
  description: string;
  portrait_path?: string | null;
  // Paths in the "photos" bucket; null = not chosen yet (auto-select), [] = none.
  reference_photo_paths?: string[] | null;
  // Painted three-view identity sheet in the "portraits" bucket (internal only).
  turnaround_path?: string | null;
  display_order?: number;
}

export interface Storybook {
  id: string;
  project_id: string;
  beats: StoryBeat[];
  cover_image_path: string | null;
  back_cover_image_path?: string | null;
  cover_brief?: string | null;
  back_cover_brief?: string | null;
  back_blurb?: string | null;
  spine_color?: string | null;
  pdf_path: string | null;
  status: "generating" | "generating_images" | "ready" | "failed";
  created_at: string;
}

export interface ShippingAddress {
  name: string;
  phone: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
}

export interface Order {
  id: string;
  project_id: string;
  storybook_id: string;
  stripe_payment_intent_id: string;
  lulu_order_id: string | null;
  status: OrderStatus;
  shipping_address: ShippingAddress;
  quantity: number;
  shipping_cents: number;
  amount_cents: number;
  created_at: string;
}
