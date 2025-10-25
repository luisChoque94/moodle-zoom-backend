# Usa una imagen base de Node.js
FROM node:20-slim

# Establece el directorio de trabajo dentro del contenedor
WORKDIR /usr/src/app

# Instala las dependencias necesarias para Puppeteer/Chromium en un entorno minimalista.
# Estas son dependencias cruciales para la renderización headless en Linux.
RUN apt-get update \
    && apt-get install -yq --no-install-recommends \
    ca-certificates \
    fonts-liberation \
    libappindicator3-1 \
    libasound2 \
    libatk-bridge2.0-0 \
    libcurl4 \
    libgbm1 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libxss1 \
    libxtst6 \
    xdg-utils \
    # Limpia el cache de apt para reducir el tamaño de la imagen
    && rm -rf /var/lib/apt/lists/*

# Copia los archivos de definición de dependencias
COPY package*.json ./

# Instala las dependencias de Node.js.
# Puppeteer descargará su propia versión de Chromium en este paso, que es la más fiable.
RUN npm install

# Copia el código fuente restante de la aplicación (incluyendo server.js)
COPY . .

# *** LÍNEAS ELIMINADAS/MODIFICADAS ***
# Eliminamos la variable PUPPETEER_EXECUTABLE_PATH para que Puppeteer use su binario descargado.
# Eliminamos PUPPETEER_SKIP_DOWNLOAD=true para asegurar que el binario se descargue en npm install.
# Eliminamos CHROME_BIN ya que no estamos usando un binario de sistema.

# Expone el puerto que la aplicación usa (3000)
EXPOSE 3000

# Comando para ejecutar la aplicación
CMD [ "npm", "start" ]
