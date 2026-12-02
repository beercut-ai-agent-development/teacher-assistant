export const vertexSource = /* glsl */ `
    attribute vec2 a_position;
    varying vec2 v_ray;

    void main() {
      v_ray = a_position;
      gl_Position = vec4(a_position, 0.0, 1.0);
    }
  `;

export const fragmentSource = /* glsl */ `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif

    varying vec2 v_ray;
    uniform float u_time;
    uniform vec2 u_pointer;
    uniform bool u_daylight;

    const float radius = 0.65;
    const int steps = 24;
    const vec3 blue = vec3(0.055, 0.31, 1.0);
    const vec3 mint = vec3(0.08, 1.0, 0.60);

    mat2 rotate(float angle) {
      float c = cos(angle);
      float s = sin(angle);
      return mat2(c, s, -s, c);
    }

    // Sample the luminous ribbons in the rotating volume between the glass surfaces.
    vec3 aurora(vec2 ray, float halfDepth) {
      float stride = (2.0 * halfDepth) / float(steps);
      mat2 spin = rotate(u_time * 0.56 + u_pointer.x * 0.48);
      mat2 tilt = rotate(-0.4 + sin(u_time * 0.49) * 0.26 + u_pointer.y * 0.32);
      vec3 light = vec3(0.0);
      float transmission = 1.0;

      for (int i = 0; i < steps; i++) {
        float z = halfDepth - (float(i) + 0.5) * stride;
        vec3 p = vec3(ray, z) / radius;
        p.xz = spin * p.xz;
        p.xy = tilt * p.xy;
        float phase = p.z * 5.2 + p.x * 3.8 - u_time * 1.12;
        float ripple = sin(phase + sin(p.z * 4.0 - u_time * 0.68) * 0.9);
        float fold = p.y + ripple * 0.28 + sin(3.1 * p.x - 3.8 * p.z + u_time * 0.8) * 0.16;
        float green = exp(-abs(fold - 0.18) * 15.0);
        float cobalt = exp(-abs(fold + 0.32 + sin(phase * 0.62) * 0.13) * 11.0);
        float strand = 0.5 + 0.5 * cos(21.0 * p.x + 7.0 * p.z + ripple * 2.0);
        float filaments = 0.48 + 0.52 * strand * strand;
        float taper = 1.0 - smoothstep(0.26, 0.96, length(p));
        float density = (green * 0.96 + cobalt * 0.75) * filaments * taper * stride;
        vec3 emission = mint * green * (0.62 + filaments) + blue * cobalt;
        light += emission * (transmission * taper * stride) * 4.2;
        transmission *= 1.0 - clamp(density * 1.45, 0.0, 0.8);
      }
      return light;
    }

    void main() {
      float distanceFromCenter = length(v_ray);
      float coverage = 1.0 - smoothstep(radius - 0.009, radius + 0.008, distanceFromCenter);
      float halo = exp(-max(distanceFromCenter - radius, 0.0) * 18.0)
        * (1.0 - smoothstep(0.84, 0.99, distanceFromCenter));
      vec3 haloColor = mix(blue, mint, smoothstep(-0.6, 0.55, v_ray.y));
      float haloStrength = u_daylight ? 0.12 : 0.24;

      if (coverage <= 0.0) {
        gl_FragColor = vec4(haloColor, halo * haloStrength);
        return;
      }

      float halfDepth = sqrt(max(radius * radius - dot(v_ray, v_ray), 0.0));
      vec3 normal = normalize(vec3(v_ray, halfDepth));
      vec3 keyLight = normalize(vec3(-0.50 + u_pointer.x * 0.34, 0.67 + u_pointer.y * 0.30, 0.54));
      vec3 bounce = normalize(vec3(0.55, -0.75, 0.34));
      float fresnel = pow(max(1.0 - normal.z, 0.0), 3.5);
      float reflection = pow(max(dot(normal, keyLight), 0.0), 27.0);
      float broadReflection = pow(max(dot(normal, keyLight), 0.0), 6.0);
      float lowerRim = pow(max(dot(normal, bounce), 0.0), 10.0);
      vec3 glass = mix(vec3(0.012, 0.041, 0.094), vec3(0.035, 0.10, 0.23), normal.z);
      glass += haloColor * (fresnel * 0.94 + lowerRim * 0.22);
      glass += vec3(0.64, 1.0, 0.88) * (reflection * 0.94 + broadReflection * 0.13);
      vec3 volume = aurora(v_ray, halfDepth);
      vec3 color = glass + volume;
      color = pow(1.0 - exp(-color * 1.35), vec3(0.77));

      if (u_daylight) {
        // Keep the luminous ribbons against the same deep glass as in dark mode.
        color = mix(color, vec3(0.35, 0.62, 0.73), 0.08);
        color += haloColor * fresnel * 0.08;
      }

      float haloAlpha = halo * haloStrength * (1.0 - coverage);
      float sphereAlpha = coverage * (u_daylight ? 0.98 + fresnel * 0.02 : 1.0);
      float alpha = sphereAlpha + haloAlpha;
      gl_FragColor = vec4((color * sphereAlpha + haloColor * haloAlpha) / alpha, alpha);
    }
  `;
