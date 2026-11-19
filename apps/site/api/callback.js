/**
 * Vercel function: GET /api/callback. Delegates to the shared login helper.
 * Needs GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and ALLOWED_RETURNS in the project's environment variables.
 */
import { handleOAuth } from './_github-oauth.js';

export function GET(request) {
  return handleOAuth(request, process.env, '/api');
}
