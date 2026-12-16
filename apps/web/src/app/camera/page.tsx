import { redirect } from "next/navigation";

export default function DentalCameraRedirectPage() {
  redirect("/consultant-chat?openCamera=1");
}
