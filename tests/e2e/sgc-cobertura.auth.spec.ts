import { expect, test } from '@playwright/test'

test('the SGC entry and retired pages go straight to the document center', async ({ page }) => {
  for (const url of ['/dashboard/sgc', '/dashboard/sgc/normativa', '/dashboard/sgc/mapa']) {
    await page.goto(url)
    await expect(page).toHaveURL(/\/dashboard\/sgc\/documentos$/)
    await expect(page.getByRole('heading', { name: 'Centro documental' })).toBeVisible()
  }
})

test('opens the SGC document center and a document detail', async ({ page }) => {
  await page.goto('/dashboard/sgc/documentos')
  await expect(page.getByRole('heading', { name: 'Centro documental' })).toBeVisible()
  await expect(page.getByPlaceholder('Buscar por código o nombre')).toBeVisible()

  const firstDocument = page.locator('tbody a[href^="/dashboard/sgc/documentos/"]').first()
  const hasDocument = (await firstDocument.count()) > 0
  test.skip(!hasDocument, 'No hay documentos SGC disponibles para validar el detalle.')

  await firstDocument.click()
  await expect(page.getByText('Archivo', { exact: true })).toBeVisible()
  await expect(page.getByText('Enlace', { exact: true })).toBeVisible()
})

test('keeps the legacy SGC expedientes URL as a compatibility redirect', async ({ page }) => {
  await page.goto('/dashboard/sgc/expedientes')

  await expect(page).toHaveURL(/\/dashboard\/rondas/)
  await expect(page.getByRole('heading', { name: 'Rondas' })).toBeVisible()
})
