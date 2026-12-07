import { redirect } from "next/navigation";

/** Batches became Storage; old links and bookmarks land there. */
export default function BatchesMoved() {
  redirect("/data/storage");
}
