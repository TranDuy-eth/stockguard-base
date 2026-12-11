import { buildLlmsTxt } from '@/lib/llmsContent';

export function GET(request: Request) {
  return new Response(buildLlmsTxt(new URL(request.url).origin), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
