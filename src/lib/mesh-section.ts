/**
 * The pages of the Mesh section and the way between them: the network, the
 * messages heard on public channels, who the gateways hear, and the packet
 * list those two are drawn from. Each page's header leads to the others, in
 * that order: what people said, where it carries, then the raw record.
 */
import { html } from "@sierragridteam/design-system/lib/template";
import { moreLink } from "@sierragridteam/design-system/lib/ui";
import { changeView, stateUrl, type State } from "./state";

const PAGES = [
  { id: "mesh", text: "Mesh network" },
  { id: "messages", text: "Messages on public channels" },
  { id: "reach", text: "Who the gateways hear" },
  { id: "packets", text: "Packets heard" },
] as const;
export type MeshPage = (typeof PAGES)[number]["id"];
/** A page of the section with nothing chosen on it. */
export const meshPageUrl = (state: State, id: MeshPage) => stateUrl({ ...changeView(state, id), node: "", compare: "", timeExplicit: false });
/** Links to the section's other pages, for a page header's `actions`. */
export function meshPages(state: State, current: MeshPage) {
  return html`<nav class="page-header__actions mesh-pages" aria-label="More of the mesh">${PAGES.filter((p) => p.id !== current).map((p) => moreLink(meshPageUrl(state, p.id), p.text))}</nav>`;
}
