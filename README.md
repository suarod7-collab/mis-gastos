# Mis gastos

PWA sencilla para registrar gastos, ingresos y gastos hormiga desde el teléfono.

- **Tus datos no salen de tu teléfono.** Se guardan en el almacenamiento del navegador del dispositivo. La app no hace ninguna petición a internet. Este repositorio solo contiene la interfaz vacía.
- Funciona sin conexión después de la primera carga.
- Moneda, decimales, tope de gasto hormiga, presupuesto mensual y categorías se configuran en *Ajustes*.
- Respaldo: *Ajustes → Exportar* (CSV o respaldo completo) e *Importar*.

## Instalar en iPhone
1. Abre el enlace en **Safari**.
2. Toca **Compartir** → **Agregar a inicio**.
3. Ábrela desde el ícono. Cada persona tiene sus propios datos en su propio teléfono.

> Si borras la app de la pantalla de inicio, se borran sus datos. Exporta un respaldo de vez en cuando.

## Publicar cambios
Al modificar archivos, cambia `VERSION` en `sw.js` (por ejemplo `misgastos-v2`) para que los teléfonos descarguen la versión nueva. El cambio aparece la segunda vez que abras la app.
