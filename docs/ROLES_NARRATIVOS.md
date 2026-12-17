# Roles narrativos — primera entrega
Objetivo: sustituir el chat externo para escritura, sin alterar combate, viajes ni posición mecánica.
- Reutilizar Character.themePalette, Character.flair y WorldLocation publicado. La identidad se resuelve por Clerk y propiedad real del personaje.
- Cada escrito guarda una instantánea de nombre, paleta y símbolos. Los comentarios son del usuario, separados del hilo; reacciones únicas por usuario, publicación y emoji.
- Primer alcance: roles públicos para usuarios autenticados o privados del autor; participación abierta o individual. Invitaciones, aprobación, respuestas a comentarios, historial, búsqueda, notificaciones, escenas móviles y modo lectura son pendientes.
- Los bloques de texto no admiten HTML ejecutable. Los medios se incorporarán únicamente con referencias verificadas de R2.
- R2: bucket privado, R2_ENDPOINT, R2_BUCKET_NAME (o R2_BUCKET), R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY; ninguna NEXT_PUBLIC. URLs de PUT y GET temporales, verificando acceso a escena en servidor. No emitir PUT hasta disponer de reservas atómicas de cuota, límites de frecuencia y confirmación HEAD/validación del contenido; eliminar objetos abandonados después de expiración. CORS no sustituye autorización. No publicar enlaces permanentes ni aceptar URLs arbitrarias.
- Límites propuestos: 9 GB globales de almacenamiento administrado, 3 MB por medio, cuota por usuario y presupuesto de operaciones; comprobar soporte de tamaño firmado y probar R2 con credenciales únicamente en producción. No prometer cero facturación.
- Compresión WebP de imágenes estáticas, conservar GIF/WebP animados. Carga diferida y ahorro de datos.
- No se ha aplicado la migración ni desplegado. Antes de fusionar: generar contrato, verificar SQL y permisos, probar API y UI, revisar límites y comportamiento ante eliminación de personajes.
