import { redirect } from 'next/navigation'

/** Ruta retirada: redirige al centro documental. */
export default function SgcNormativaRetiradaPage() {
  redirect('/dashboard/sgc/documentos')
}
