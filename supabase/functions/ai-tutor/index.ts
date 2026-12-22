import { createAiTutorHandler } from "./handler.ts";

Deno.serve(
  createAiTutorHandler({
    env: { get: (name) => Deno.env.get(name) },
  }),
);
