#!/bin/bash
# Cria o projeto do Xcode do "Meu NIR Conector" para iPhone e iPad a partir da pasta "extensao".
cd "$(dirname "$0")" || exit 1
echo "== Meu NIR Conector para Safari (iPad/iPhone) =="
if ! xcode-select -p 2>/dev/null | grep -q "Xcode.app"; then
  echo
  echo "O Mac ainda não está usando o Xcode completo."
  echo "Abra o Xcode uma vez (aceite os termos) e rode no Terminal:"
  echo "  sudo xcode-select -s /Applications/Xcode.app"
  echo "Depois clique de novo neste arquivo."
  read -r -p "Pressione Enter para fechar." _
  exit 1
fi
TOOL=safari-web-extension-packager
xcrun --find "$TOOL" >/dev/null 2>&1 || TOOL=safari-web-extension-converter
xcrun "$TOOL" "$PWD/extensao" \
  --project-location "$PWD/projeto-xcode" \
  --app-name "Meu NIR Conector" \
  --bundle-identifier "br.scir.conector" \
  --swift --ios-only --copy-resources --no-prompt --force
STATUS=$?
echo
if [ $STATUS -eq 0 ]; then
  echo "Pronto. O projeto abriu no Xcode (pasta projeto-xcode)."
else
  echo "Não deu certo (código $STATUS). Copie as mensagens acima e mande para o Claude."
fi
read -r -p "Pressione Enter para fechar." _
