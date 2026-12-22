/** What a gateway hears is part of that radio's own page now. Old addresses go there; without a gateway, to the radios on Mesh. */
import type { Context } from "../context";
import { changeView, nodeUrl, stateUrl } from "../state";
import { navigate } from "@sierragridteam/design-system/lib/app";

export async function mount({ state }: Context) {
  const key = state.gateway || state.node;
  void navigate(key ? nodeUrl(state, key) : stateUrl(changeView(state, "mesh")), { replace: true });
}
