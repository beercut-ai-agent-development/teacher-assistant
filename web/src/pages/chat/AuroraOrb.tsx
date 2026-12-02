import { useEffect, useRef } from 'react'
import { useThemeMode } from '../../app/theme-mode'
import { usePrefersReducedMotion } from '../../motion/useMediaPreference'
import { fragmentSource, vertexSource } from './auroraShader'

export function AuroraOrb({ isThinking = false }: { isThinking?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { appearance } = useThemeMode()
  const reducedMotion = usePrefersReducedMotion()

  useEffect(() => {
    if (!window.WebGLRenderingContext) return
    const canvas = ref.current
    const gl = canvas?.getContext('webgl', { alpha: true, premultipliedAlpha: false, depth: false, powerPreference: 'low-power' })
    if (!canvas || !gl) return

    const vertex = gl.createShader(gl.VERTEX_SHADER)
    const fragment = gl.createShader(gl.FRAGMENT_SHADER)
    const program = gl.createProgram()
    const buffer = gl.createBuffer()
    let frame = 0

    const stop = () => {
      cancelAnimationFrame(frame)
      frame = 0
    }
    const clean = () => {
      stop()
      gl.deleteShader(vertex)
      gl.deleteShader(fragment)
      gl.deleteProgram(program)
      gl.deleteBuffer(buffer)
      delete canvas.dataset.rendered
    }
    if (!vertex || !fragment || !program || !buffer) return clean
    gl.shaderSource(vertex, vertexSource)
    gl.shaderSource(fragment, fragmentSource)
    gl.compileShader(vertex)
    gl.compileShader(fragment)
    if (!gl.getShaderParameter(vertex, gl.COMPILE_STATUS) || !gl.getShaderParameter(fragment, gl.COMPILE_STATUS))
      return clean
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return clean

    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const position = gl.getAttribLocation(program, 'a_position')
    gl.enableVertexAttribArray(position)
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
    const time = gl.getUniformLocation(program, 'u_time')
    gl.uniform2f(gl.getUniformLocation(program, 'u_pointer'), 0, 0)
    gl.uniform1i(gl.getUniformLocation(program, 'u_daylight'), appearance === 'light' ? 1 : 0)
    gl.viewport(0, 0, canvas.width, canvas.height)
    const start = performance.now()
    const rotationInterval = isThinking ? 420 : 1000
    const draw = (seconds: number) => {
      gl.uniform1f(time, seconds)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    const tick = (now: number) => {
      draw(0.65 + (now - start) / rotationInterval)
      frame = requestAnimationFrame(tick)
    }
    const sync = () => {
      stop()
      if (!reducedMotion && !document.hidden && !gl.isContextLost()) frame = requestAnimationFrame(tick)
    }
    const loseContext = () => {
      stop()
      delete canvas.dataset.rendered
    }
    draw(0.65)
    canvas.dataset.rendered = ''
    sync()
    document.addEventListener('visibilitychange', sync)
    canvas.addEventListener('webglcontextlost', loseContext)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      canvas.removeEventListener('webglcontextlost', loseContext)
      clean()
    }
  }, [appearance, isThinking, reducedMotion])

  return (
    <span className="reload-orb" data-thinking={isThinking ? '' : undefined} aria-hidden="true">
      <canvas ref={ref} width={176} height={176} />
    </span>
  )
}
