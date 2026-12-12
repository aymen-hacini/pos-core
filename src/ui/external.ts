import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../adapters/tauri-db";
import { waLink } from "../core/whatsapp";
import { errorText } from "./components/kit";
import { usePos } from "./store";

/** Opens WhatsApp on that number with the message typed in; the shop presses Send. */
export async function openWhatsApp(phone: string | null | undefined, text: string): Promise<void> {
  const url = waLink(phone, text);
  try {
    if (isTauri()) await invoke("open_url", { url });
    else window.open(url, "_blank", "noopener");
  } catch (e) {
    usePos.getState().toast("error", errorText(e));
  }
}
