# Xahya — Auditoría posfusión del combate V1 con reloj compartido

**Fecha:** 30 de noviembre de 2026  
**Base fusionada:** PR #279, commit `2f2f24ea140a6efda902e62e8857af55751d8462` en `main`  
**Rama aislada:** `audit/combat-v1-shared-clock-postmerge-20261130`  
**Estado del diagnóstico:** revisión técnica inicial + pruebas automáticas. **No equivale a certificación visual, funcional humana ni a migración completa de la totalidad de V1.**

## Decisión de arquitectura (invariante)

- Único HUD humano: `app/combat/[id]/CombatEncounter.tsx`, con los dos planos, modales, equipo, inventario, habilidades, stats, efectos y música de V1. No volver a sustituirlo por `CombatV2Encounter`.
- Única fuente de reglas del personaje: `lib/combat/turn-engine.ts`. El modo interno `SCHEDULED` ejecuta las mismas fórmulas con un tick absoluto autorizado externamente. No convertir los ticks en una barra gastable.
- `lib/combat/action-timeline.ts` autoriza tiempo, simultaneidad, reservas PA, ventanas defensivas y fronteras de 100 ticks; **no calcula daño por sí mismo**.
- La interfaz V1 previa y las sesiones sin modo temporal no deben alterar sus reglas de compatibilidad.
- Ninguna modificación de la rama de auditoría se desplegará sin QA humana y sin una orden posterior de la propietaria.

## Matriz de revisión

| Área | Hallazgo verificado | Estado | Riesgo/acción restante |
|---|---|---|---|
| Ruta e interfaz | `page.tsx` elige el **mismo componente V1** con `mode="TIMELINE"` para sesiones de reloj; la ruta histórica sigue V1. | Integrado | QA visual móvil/escritorio, modales y accesibilidad |
| Reloj global | `action-timeline.ts` conserva ticks absolutos y eventos con `startsAtTick/endsAtTick`; `turn-engine.ts` evita gastar `spentTicks` en `SCHEDULED`. | Pruebas básicas aprobadas | Auditar todas las llamadas con reloj y fronteras en rondas largas |
| Iniciativa / simultaneidad | Reserva y resolución por lote con snapshot temporal; dos eventos del mismo tick se procesan juntos. | Pruebas parciales | Pruebas cruzadas de daño letal, efectos simultáneos y movimientos forzados |
| Ataques físicos | El adaptador invoca **V1** para contacto/daño; retiene geometría, alcance y tipos; un objetivo que escapa durante el ataque debe producir fallo, no error de sesión. | Integrado con pruebas | Ampliar casos MOVE y proyectiles durante el viento del ataque |
| Movimiento | MOVE usa reglas V1, sin cobrar ticks como presupuesto; el desplazamiento temporal y las colisiones deben ser causales. | Parcial | Movimiento intermedio y colisiones dinámicas no se interpolan en todos los comandos |
| Bloqueo | Una guardia cubre varios impactos en la misma ventana sin segundo cobro; desgaste por impacto, cierre incluido en empate temporal. | Pruebas automatizadas | Probar rotura del arma a mitad de ventana y guardias frente a áreas |
| Esquiva | Vector V1 reservado y desplazamiento progresivo durante su ventana; ataques distintos consultan posiciones distintas. | Pruebas automatizadas | Barreras dinámicas, evasión con proyectiles y campos, efectos simultáneos |
| Coste de esquiva | La UI anterior ofrecía la esquiva móvil de 2 PA con solo 1 PA disponible y no permitía la variante estacionaria de 1 PA. | **Corregido en esta rama** | Probar en móvil y con velocidad extrema |
| PvP / información privada | `publicPvPTimelineStatus` oculta eventos rivales aún no confirmados y mantiene decisiones autenticadas por usuario. | Pruebas parciales | Pruebas adversariales de espectadores, reintentos y múltiples sesiones |
| Inventario / durabilidad | Persistencia de cambios de equipo en transacción y resultado V1 reutilizado en los adaptadores; los IDs de copias rivales son privados. | Pruebas especializadas | QA real: consumibles, escudos secundarios, autorreparación, lanzamiento y recuperación |
| Magia/habilidades | La API temporal exige plan aprobado y admite subconjuntos de soporte, ofensiva, creación, invocación, fusión y cargas. El catálogo V1 se mantiene visible, pero solo habilita una habilidad si su ID fue autorizado por el GET temporal del propio jugador. | **Paridad V1 incompleta; UI protegida en esta rama** | Validar todos los grafos/micromódulos y eliminar las restricciones de compatibilidad artificiales sin alterar el coste |
| Objetivos secundarios | Ataques básicos dirigidos a invocaciones y espejos validan propiedad/rango al declarar; V1 calcula daño, integridad y reflejo en un lote temporal atómico. | **Implementado en la rama de auditoría, pendiente de CI** | Extender a proyectiles con vuelo y habilidades de ataque a secundarios |
| Invocaciones | Se reactivaron `COMMAND_SUMMON ACT/ATTACK`: ejecutan contactos y ataques por V1 a fin de intervalo, proyectan integridad/estados y excluyen la acción autónoma duplicada en el mismo tick. | **Implementado en la rama de auditoría, pendiente de CI** | Probar objetivos móviles y todas las combinaciones de microefectos de criaturas |
| Karma | `BOOST_KARMA` usa aprobación en servidor con estadísticas derivadas V1, recibe 1 PA y cobra karma real al terminar bajo la misma transacción; preserva reintentos y elimina los boosts al finalizar combate. | **Implementado en la rama de auditoría, pendiente de CI** | Verificar saldos reales y simultaneidad de dos carteras en QA humana |
| Defensa con construcciones | Se agregó `PREPARE_REACTION CONSTRUCTION` con ID de bloque V1 propio, cercano e intacto, coste de 1 PA y ventana temporal; la reacción V1 sigue comprobando geometría, resistencia y desgaste. Si se rompe, deja de proteger sin reembolso. | **Implementado en esta rama, pendiente de CI y QA** | Probar impactos sucesivos sobre un bloque debilitado y áreas mágicas simultáneas |
| Efectos pasivos/estados | `assertBasicTimelineEligible` permite ahora boosts de karma y estados ya compatibles, pero aún filtra estados legados y grafos pasivos que no puede resolver de modo temporal seguro. | **Paridad pendiente** | Completar caducidades, micromódulos no autorizados, daños/estados simultáneos y autorreparación V1 |
| Narrativa/UI | V1 preserva narración, HUD original, música, stats e inventario. Mensajes de acción ahora distinguen reserva temporal de efecto consumado. | Integrado | QA de 0 daño, aviso de evasión, resultados guardados y narrativas completas |
| Actualización de datos | Polling con ETag; consultas antiguas podían mostrar un error posterior a una respuesta de acción más nueva. | **Corregido en esta rama** | Probar conexión móvil lenta, reintentos y cambio de pestaña |
| Despliegue | PR #279 fusionada en `main`, **sin despliegue manual realizado en esta auditoría**. | No verificado en producción | Mantener Vercel manual; QA antes del próximo deploy |

## Cambios implementados en la rama de auditoría

1. Se conserva el aspecto y los controles V1. Las funcionalidades ahora integradas de karma, órdenes manuales de invocaciones y ataques básicos a objetivos secundarios se habilitan, mientras que los proyectiles/ataques especiales incompatibles siguen protegidos y explicados.
2. Se habilitan ambas formas de esquiva temporal desde el modal original: **estacionaria de 1 PA** y **móvil de 2 PA**. El botón comprueba PA según la elección antes de enviar.
3. Los errores de un GET obsoleto no sobrescriben la respuesta de una acción/posterior.
4. El inventario visual de habilidades V1 sigue mostrando todas sus entradas, pero desactiva lanzamiento, preparación de área y creación cuando la API temporal no autoriza el ID de esa habilidad. Se conserva el catálogo autorizado tras un POST y se recalcula en GET.
5. Se añadieron ejecutores temporales de V1 para karma, acciones manuales de invocaciones y ataques básicos a criaturas/espejos. La ficha y las fórmulas siguen en V1; el reloj reserva PA y tiempo. La transacción descuenta karma al finalizar, no en el botón.
6. Los proyectiles dirigidos y habilidades con objetivos secundarios siguen separados: necesitan resolver su vuelo, intercepción, reflejo y efectos según el mismo tiempo.
7. Nuevas pruebas de regresión para coste real de defensa, no filtración de permisos, habilidades autorizadas, karma idempotente, contactos manuales de criaturas, impactos sobre criaturas/espejos y límites explícitos del transporte temporal.
8. Defensa `CONSTRUCTION` con declaración, propiedad y alcance comprobados por el servidor; cobertura V1 por tick, conservando estado, desgaste y expiración por rotura.

## Bloqueantes para declaración «V1 completamente recuperada»

**P0 — Paridad de mecánicas:** se implementaron karma, `COMMAND_SUMMON ACT/ATTACK`, golpes básicos contra invocaciones/espejos y cobertura temporal por construcción. **Siguen pendientes** las variantes de habilidades con objetivos secundarios, disparos físicos dirigidos con vuelo y grafos/estados pasivos de V1 sin resolutor temporal. Estas variantes permanecen rechazadas hasta poder ejecutarlas con seguridad, sin suplantar fórmulas de V1.

**P1 — Causalidad del tiempo:** demostrar con pruebas de frontera que una acción que empezó legalmente no causa error porque otro personaje se movió antes del impacto; los golpes pueden fallar, las guardias pueden romperse, las esquivas se detienen ante obstáculos y los recursos no se descuentan dos veces.

**P1 — Completitud UI:** el HUD V1 debe mostrar todos los datos públicos del NPC (raza/perks/habilidades publicables sin secretos), costos correctos para todas las acciones, y no debe dejar controles utilizables que la API rechace por incompatibilidad de protocolo.

**P1 — Privacidad/economía:** PvP con ambos dueños, espectador, doble envío y cronología prolongada; karma y consumibles contra inventario verdadero con bloqueo de fila.

**P2 — QA visual y humano:** en móvil real revisar ambos lienzos, trazado, scroll, apertura/cierre de modales, música, ataque desde distintos puntos, resultados de cero daño y recuperación de sesiones antiguas. Ninguna suite headless sustituye esto.

## Criterio de aceptación antes de desplegar

- La suite automática y compilación deben quedar verdes **en la rama exacta a fusionar**.
- Probar combate legacy y combate temporal sin regresión; emular simultaneidad y fronteras 99/100/101/200.
- Un jugador puede completar encuentros con todas las órdenes permitidas sin toparse con un comando temporal no implementado, o la limitación aparece claramente antes de intentar pagar recursos.
- No hay conversión de ticks a presupuesto, cobros repetidos por defensa sostenida, ni un segundo motor que recalcule daño.
- Una revisión humana aprueba explícitamente la UI V1 antes de fusionar los siguientes cambios de paridad y antes de desplegar.
