# BlockBeat — mapas

Catálogo de mapas do **BlockBeat**, mod de ritmo + mira em primeira pessoa para Minecraft (Fabric 1.21.1).

**Site:** https://yay99857.github.io/blockbeat · **Jogar no navegador:** https://yay99857.github.io/blockbeat/demo/

No jogo, `/blockbeat browse` abre este catálogo e baixa os mapas. Em servidores, `/bbduel challenge <jogador> <mapa>`
desafia alguém; se a pessoa não tiver a música, o mod baixa daqui antes do duelo começar.

## Enviar um mapa

1. Monte o `.bbmap` (formato em [`SPEC.md`](https://github.com/yay99857/blockbeat/blob/main/SPEC.md)):
   - de um beatmap do osu! (`.osz` ou `.osu` + áudio), com o conversor do projeto:
     `node scripts/osu2bbmap.js musica.osz --id meu-mapa --mapper SeuNick`
   - ou no Minecraft, com `/blockbeat export <música>` (mapa gerado automaticamente).
2. O arquivo precisa se chamar `<id>.bbmap`, com `id` em `[a-z0-9-]` (4 a 32 caracteres), e o `audio.sha256`
   precisa bater com o áudio dentro do pacote. O build confere tudo isso.
3. Abra um pull request adicionando o arquivo em `maps/`. Ao ser aceito, o site é republicado sozinho.

Se o mapa veio de um beatmap do osu! feito por outra pessoa, peça permissão e dê o crédito em `mapper`.

## Pedir remoção

Se você detém os direitos de uma música ou de um mapa publicado aqui e quer que ele seja retirado,
[abra uma issue](https://github.com/yay99857/blockbeat/issues/new?title=Remo%C3%A7%C3%A3o%20de%20mapa)
dizendo qual mapa (o `id`) e quem você representa.

## Desenvolvimento

```
npm ci
npm run build                     # gera _site/
python -m http.server -d _site    # http://localhost:8000
```

`/blockbeat api http://localhost:8000` aponta o mod para o site local.

## Licença

Código (scripts e páginas): MIT, © 2026 yay1147. Os mapas pertencem a quem os fez; as músicas, aos seus detentores.
