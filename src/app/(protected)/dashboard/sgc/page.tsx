import { redirect } from 'next/navigation'

/** El Sistema de Gestión solo alberga documentos: la entrada va directo al centro documental. */
export default function SgcInicioPage() {
  redirect('/dashboard/sgc/documentos')
}
