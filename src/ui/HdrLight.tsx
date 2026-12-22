import { useEffect, useRef } from 'react'

/** Far above any screen's peak, so the browser clamps it to the brightest white available. */
const BRIGHTER_THAN_WHITE = 8

/**
 * Fills its parent with HDR white, which is brighter than #fff on HDR screens.
 * CSS colours stop at #fff; a WebGPU canvas with extended tone mapping does not.
 * Stays transparent where that isn't supported, leaving the parent's plain white.
 */
export function HdrLight() {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let device: GPUDevice | undefined
    let cancelled = false
    const light = async () => {
      const adapter = await navigator.gpu?.requestAdapter()
      if (!adapter || cancelled) return
      device = await adapter.requestDevice()
      const context = canvas.current?.getContext('webgpu')
      if (cancelled || !context) return device.destroy()
      context.configure({
        device,
        format: 'rgba16float',
        toneMapping: { mode: 'extended' },
      })
      const encoder = device.createCommandEncoder()
      const white = BRIGHTER_THAN_WHITE
      encoder
        .beginRenderPass({
          colorAttachments: [
            {
              view: context.getCurrentTexture().createView(),
              clearValue: { r: white, g: white, b: white, a: 1 },
              loadOp: 'clear',
              storeOp: 'store',
            },
          ],
        })
        .end()
      device.queue.submit([encoder.finish()])
    }
    light().catch(() => {
      // No usable GPU: the plain white frame still shows.
    })
    return () => {
      cancelled = true
      device?.destroy()
    }
  }, [])

  return <canvas ref={canvas} className="hdr-light" width={16} height={16} aria-hidden="true" />
}
