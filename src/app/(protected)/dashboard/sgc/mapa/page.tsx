import { redirect } from 'next/navigation'

/** Ruta retirada: redirige al centro documental. */
export default function SgcMapaRetiradoPage() {
  redirect('/dashboard/sgc/documentos')
}
