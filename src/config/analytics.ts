/**
 * Visit counting and error reports (the design system's Analytics, to
 * PostHog). One PostHog project serves every Sierra site; this one's events
 * carry `site: "grid"`.
 *
 * It runs only in a build that was given the key, and only on the hosts
 * listed: the deploy passes the key, so checks, local builds and previews
 * send nothing. The two overrides exist to try it locally against an
 * endpoint of your own (docs/architecture.md, "Analytics").
 */
const env = import.meta.env;
const list = (value: string | undefined) => value?.split(",").map((item) => item.trim()).filter(Boolean);

export const ANALYTICS = {
  key: env.PUBLIC_POSTHOG_KEY as string | undefined,
  site: "grid",
  hosts: list(env.PUBLIC_POSTHOG_HOSTS) ?? ["grid.sierragridteam.org"],
  apiHost: (env.PUBLIC_POSTHOG_API_HOST as string | undefined) || undefined,
};
