/**
 * Orden compartido por Next y Convex para resolver carpetas homónimas.
 * @param {{ id: string, createdTime?: string }} a
 * @param {{ id: string, createdTime?: string }} b
 */
export function compararCarpetasDrive(a, b) {
  if (a.createdTime !== b.createdTime) {
    if (!a.createdTime) return 1
    if (!b.createdTime) return -1
    return a.createdTime < b.createdTime ? -1 : 1
  }
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1
}
