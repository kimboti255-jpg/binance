FROM php:8.2-apache

# 1. Install Node.js, SQLite, na zana za msingi
RUN apt-get update && apt-get install -y \
    curl \
    sqlite3 \
    libsqlite3-dev \
    && curl -sL https://deb.nodesource.com/setup_18.x | bash - \
    && apt-get install -y nodejs \
    && docker-php-ext-install pdo pdo_sqlite \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# 2. Redirection kwa ajili ya Dashboard/Landing Page (Ikiwa index.php yako ipo)
# Kumbuka: Kuweka index.php ya uelekezaji kabla ya COPY kunaweza kufutwa na COPY yako.
# Ni bora kuweka faili hili kwenye mradi wako wa ndani badala ya kuunda hapa.
# RUN echo '<?php header("Location: index.php"); exit(); ?>' > /var/www/html/index.php

# 3. Copy mafaili yako yote
COPY . /var/www/html/

# 4. Weka permission sahihi kwa Apache (www-data)
RUN chown -R www-data:www-data /var/www/html \
    && find /var/www/html -type d -exec chmod 755 {} \; \
    && find /var/www/html -type f -exec chmod 644 {} \;

WORKDIR /var/www/html

# 5. Install Node dependencies
RUN if [ -f package.json ]; then npm install --production; fi

# 6. Badilisha Port ya Apache kwenda 7860 (kwa usahihi zaidi)
RUN sed -i 's/Listen 80/Listen 7860/' /etc/apache2/ports.conf \
    && sed -i 's/<VirtualHost \*:80>/<VirtualHost *:7860>/' /etc/apache2/sites-available/000-default.conf

EXPOSE 7860

# 7. Script ya Kuanzisha (Inashauriwa kuunda faili tofauti ya entrypoint.sh)
# CMD ya sasa inaweza kufanya kazi, lakini si salama. Tunaboresha kidogo.
# Tunaunda script ndogo ndani ya container ili kusimamia michakato.
RUN echo '#!/bin/bash\n\
set -e\n\
if [ -f oi.js ]; then PORT=3040 node oi.js &\n\
fi\n\
if [ -f oi_runner.js ]; then node oi_runner.js &\n\
fi\n\
exec apache2-foreground' > /usr/local/bin/start.sh \
    && chmod +x /usr/local/bin/start.sh

CMD ["/usr/local/bin/start.sh"]