import { authkitProxy } from '@workos-inc/authkit-nextjs'

export default authkitProxy({
  // Redirige a /login si el usuario no está autenticado al acceder a rutas protegidas
  middlewareAuth: {
    enabled: true,
    unauthenticatedPaths: [
      '/',
      '/login',
      '/login/start',
      '/auth/callback',
      '/denied',
      '/guia.html',
      '/docs/screenshots/:path*',
      // F4 (#15): los route handlers de archivos exigen la sesión con `withAuth()` y
      // responden 401 JSON; un redirect a /login rompería las subidas por trozos (PUT).
      '/api/archivos/:path*',
    ],
  },
})

export const config = {
  matcher: [
    '/((?!agent/(?:me|auth(?:/claim(?:/complete)?)?|v1(?:/.*)?)/?$|sgc(?:/.*)?$|_next/static|_next/image|favicon.ico|fonts/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ttf|woff2?)$).*)',
  ],
}
