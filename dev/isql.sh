#!/bin/sh
# Виконати SQL з stdin у локальній копії бази: ./isql.sh < query.sql
docker exec -i procraft-fb /opt/firebird/bin/isql -user SYSDBA -password masterkey -ch UTF8 -q /var/lib/firebird/data/sklad.fdb
