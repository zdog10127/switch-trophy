/**
 * Troféus Switch — GitHub login helper as a Cloudflare Worker (optional: the site's Vercel functions in
 * apps/site/api do the same job). Routes: /login and /callback. See docs/CONTAS.md.
 */
import { handleOAuth, isAllowedReturn } from '../../../apps/site/api/_github-oauth.js';

export { isAllowedReturn };

export default {
  fetch: (request, env) => handleOAuth(request, env, ''),
};
