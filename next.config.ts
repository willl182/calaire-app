import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // F4 (#14): los archivos van por trozos a /api/archivos/subidas; este margen solo
    // cubre formularios que aún envían datos por server action (p. ej. el CSV de
    // puntajes PT). Por debajo del límite de cuerpo de Vercel (4,5 MB).
    serverActions: { bodySizeLimit: "4mb" },
  },
};

export default nextConfig;
