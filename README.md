# Tryaddsistant — Telegram Task Management Bot

Bot de Telegram para gestion colaborativa de tareas entre directivos de la empresa. Permite crear, actualizar y completar tareas mediante **notas de voz** y **mensajes de texto**, con transcripcion local y procesamiento inteligente via Claude AI.

## Arquitectura

```
Director envia nota de voz o texto en Telegram
        |
        v
   grammY bot recibe mensaje
        |
        |-- Texto --> usar directamente
        |
        '-- Nota de voz --> descargar .ogg
                            --> ffmpeg convierte .ogg a .wav
                            --> whisper.cpp transcribe a texto en espanol
        |
        v
   Transcripcion enviada a Anthropic Claude API con:
     - Info del usuario (nombre, rol)
     - Tareas pendientes/en progreso del equipo
     - Prompt para devolver JSON estructurado
        |
        v
   Claude devuelve acciones: crear, actualizar, completar tareas
        |
        v
   Se ejecutan contra PostgreSQL local
   Se responde al director con confirmacion
```

## Prerequisitos

- **VPS**: Ubuntu 22.04+, 4 GB RAM, 2 vCPUs
- **Bot de Telegram**: Token de BotFather
- **Anthropic API Key**: Para el procesamiento de lenguaje natural

## Instalacion

```bash
# 1. Clonar el repositorio
git clone <repo-url> /home/taskbot/app
cd /home/taskbot/app

# 2. Ejecutar script de setup (solo la primera vez)
chmod +x setup.sh
sudo ./setup.sh

# 3. Configurar variables de entorno
cp .env.example .env
nano .env  # Llenar tokens y contrasenas

# 4. Instalar dependencias y compilar
npm install
npm run build

# 5. Agregar directivos iniciales
psql $DATABASE_URL <<SQL
INSERT INTO directors (telegram_id, full_name, role) VALUES
(123456789, 'Maria Lopez', 'CEO'),
(987654321, 'Carlos Ruiz', 'CTO'),
(555555555, 'Ana Garcia', 'CFO');
SQL

# 6. Iniciar con pm2
pm2 start ecosystem.config.js

# 7. Habilitar auto-inicio en reboot
pm2 startup
pm2 save
```

## Comandos del Bot

| Comando | Descripcion |
|---------|------------|
| `/mis_tareas` | Ver mis tareas pendientes y en progreso |
| `/todas` | Ver todas las tareas pendientes del equipo |
| `/resumen` | Generar el resumen semanal ahora |
| `/ayuda` | Mostrar comandos disponibles |

Ademas de comandos, puedes enviar **notas de voz** o **texto libre** para crear, actualizar o completar tareas de forma natural.

## Agregar / Eliminar Directivos

```sql
-- Agregar un nuevo director
INSERT INTO directors (telegram_id, full_name, role)
VALUES (111222333, 'Pedro Martinez', 'COO');

-- Desactivar un director (no eliminar, para mantener historial)
UPDATE directors SET is_active = false WHERE telegram_id = 111222333;
```

Para obtener tu `telegram_id`, envia un mensaje a @userinfobot en Telegram.

## Logs y Monitoreo

```bash
# Ver logs en tiempo real
pm2 logs telegram-taskbot

# Archivos de log
/var/log/taskbot/output.log  # Salida normal
/var/log/taskbot/error.log   # Errores

# Estado del proceso
pm2 status
```

## Actualizar el Bot

```bash
cd /home/taskbot/app
git pull
npm install
npm run build
pm2 restart telegram-taskbot
```

## Costos Estimados

| Concepto | Costo mensual |
|----------|--------------|
| VPS (4 GB RAM) | ~$12-20 USD |
| Anthropic API (equipo pequeno) | ~$1-3 USD |
| **Total** | **~$13-23 USD** |

## Resumen Semanal

Cada domingo a las 9:00 AM (hora Ciudad de Mexico), el bot envia automaticamente un resumen al grupo configurado en `TELEGRAM_GROUP_CHAT_ID` con:
- Tareas completadas en la semana
- Tareas en progreso
- Tareas pendientes

## Troubleshooting

**El bot no responde:**
- Verificar que pm2 esta corriendo: `pm2 status`
- Revisar logs: `pm2 logs telegram-taskbot`
- Verificar el token: `echo $TELEGRAM_BOT_TOKEN`

**Whisper timeout / no transcribe:**
- Verificar que whisper.cpp esta compilado: `ls /opt/whisper.cpp/main`
- Verificar el modelo: `ls /opt/whisper.cpp/models/ggml-small.bin`
- Probar manualmente: `/opt/whisper.cpp/main -m /opt/whisper.cpp/models/ggml-small.bin -l es -nt -f test.wav`

**Error de conexion a PostgreSQL:**
- Verificar que PostgreSQL esta corriendo: `sudo systemctl status postgresql`
- Verificar credenciales en `.env`
- Probar conexion: `psql $DATABASE_URL -c 'SELECT 1'`

**El bot no procesa en grupo:**
- En grupos, el bot solo responde si lo mencionas (@botname) o si respondes a uno de sus mensajes
- Verificar que el bot tiene permisos de lectura en el grupo
