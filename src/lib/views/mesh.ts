/** The section's home. An old `?node=` link goes to that radio's own page. */
import { navigate } from "@sierragridteam/design-system/lib/app";
import { mountNetwork } from "./mesh-network";
import type { Context } from "../context";
import { nodeUrl } from "../state";

export async function mount(ctx: Context) {
  if (ctx.state.node) return void navigate(nodeUrl(ctx.state, ctx.state.node), { replace: true });
  return mountNetwork(ctx);
}
