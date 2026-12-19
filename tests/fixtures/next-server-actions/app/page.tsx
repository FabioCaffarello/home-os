import { updateAction } from "../features/profile";
import { UpdateForm } from "./update-form";

export default function Page() {
  return <UpdateForm action={updateAction} />;
}
