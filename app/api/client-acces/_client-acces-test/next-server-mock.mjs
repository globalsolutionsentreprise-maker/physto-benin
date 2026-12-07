// Mock minimal de next/server. NextResponse.json(data, init) → vraie Response Web.
export const NextResponse = {
  json(data, init) {
    return new Response(JSON.stringify(data), {
      status: init?.status || 200,
      headers: { "content-type": "application/json", ...(init?.headers || {}) },
    });
  },
};
