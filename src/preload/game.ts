import { webFrame } from 'electron'
import { GAME_SHIM } from '../shared/gameShim'

// Roda no mundo da página antes dos scripts do jogo, para pegar o
// requestAnimationFrame e o AudioContext desde o primeiro quadro.
void webFrame.executeJavaScript(GAME_SHIM).catch(() => {})
