// «Вход»: the choice of a demo role, the access code and «Войти». Built from the Astryx
// `login-card` page template (a centred column with the form in a card) over the React Bits
// Aurora background in the palette's mint and sky, which is not mounted at all when the user
// prefers reduced motion. A light follows the pointer over the two roles (React Bits SpotlightCard).
import { useState, type CSSProperties } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { Center } from '@astryxdesign/core/Center'
import { Card } from '@astryxdesign/core/Card'
import { Grid } from '@astryxdesign/core/Grid'
import { Heading } from '@astryxdesign/core/Heading'
import { SelectableCard } from '@astryxdesign/core/SelectableCard'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Button } from '@astryxdesign/core/Button'
import { Banner } from '@astryxdesign/core/Banner'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { ApiError } from '../../api/client'
import { useHealth } from '../../api/queries'
import { formatStandTime } from '../../app/format'
import { useSession } from '../../app/session'
import { useThemeMode } from '../../app/theme-mode'
import { auroraStops } from '../../motion/palette'
import { usePrefersReducedMotion } from '../../motion/useMediaPreference'
import Aurora from '../../reactbits/Aurora/Aurora'
import BlurText from '../../reactbits/BlurText/BlurText'
import SpotlightCard from '../../reactbits/SpotlightCard/SpotlightCard'
import { DEMO_ROLES } from './roles'

const PRODUCT_NAME = 'Помощник преподавателя'

// The page paints its own ground (it has no shell) and isolates a stacking context, so the
// aurora at z-index -1 sits above that ground and under the form.
const pageStyle: CSSProperties = {
  backgroundColor: 'var(--color-background-body)',
  isolation: 'isolate',
}

/** The spotlight's own surface and border, from the palette (React Bits takes them inline). */
const spotlightFrame = {
  '--rb-spotlight-card-surface': 'transparent',
  '--rb-spotlight-card-border': 'transparent',
  '--rb-spotlight-card-shadow': 'none',
} as CSSProperties

function StandStatus() {
  const health = useHealth()
  if (health.data) {
    return (
      <HStack gap={2} vAlign="center">
        <StatusDot variant="success" label="Стенд работает" />
        <Text type="supporting" color="secondary">
          Стенд работает, время стенда: {formatStandTime(health.data.now)}
        </Text>
      </HStack>
    )
  }
  if (health.isError) {
    return (
      <HStack gap={2} vAlign="center">
        <StatusDot variant="error" label="Сервер не отвечает" />
        <Text type="supporting" color="secondary">
          Сервер не отвечает. Войти получится, когда он запустится.
        </Text>
      </HStack>
    )
  }
  return null
}

export function LoginPage() {
  const { token, signIn } = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  const reduceMotion = usePrefersReducedMotion()
  const { appearance } = useThemeMode()

  const [roleId, setRoleId] = useState(DEMO_ROLES[0].id)
  const [accessCode, setAccessCode] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const from = (location.state as { from?: string } | null)?.from ?? '/'
  if (token && !isSubmitting) return <Navigate to={from} replace />

  const submit = async () => {
    if (isSubmitting) return
    setIsSubmitting(true)
    setCodeError(null)
    setFormError(null)
    try {
      await signIn(roleId, accessCode.trim() || undefined)
      navigate(from, { replace: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Войти не удалось.'
      if (error instanceof ApiError && error.code === 'invalid_credentials') setCodeError(message)
      else setFormError(message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Center className="reload-shell reload-login" data-appearance={appearance} role="main" axis="both" padding={6} minHeight="100dvh" style={pageStyle}>
      {!reduceMotion && (
        <Aurora
          className="aurora-backdrop"
          colorStops={[...auroraStops[appearance]]}
          lightMode={appearance === 'light'}
          amplitude={0.9}
          blend={0.6}
          speed={0.5}
          height={0.4}
          opacity={appearance === 'light' ? 0.55 : 0.8}
          mouseInteraction={false}
        />
      )}
      <VStack gap={6} width="100%" maxWidth={560}>
        <VStack gap={3} hAlign="center" className="reload-login-heading">
          <img className="reload-login-icon" src="/brand/icon.svg" alt="" />
          <Heading level={1} type="display-2">
            {reduceMotion ? PRODUCT_NAME : <BlurText as="span" text={PRODUCT_NAME} trigger="load" delay={90} />}
          </Heading>
          <Text type="large" className="reload-login-intro">
            Готовит планы занятий, задания, объявления и слайды по материалам ваших курсов и публикует их только
            после вашего подтверждения.
          </Text>
        </VStack>

        <Card className="reload-login-card" padding={6} width="100%" elevation="med">
          <VStack gap={5}>
            <VStack gap={3} role="group" aria-labelledby="demo-role-title">
              <VStack gap={1}>
                <Heading level={2} id="demo-role-title">
                  Войти в демо-роль
                </Heading>
                <Text color="secondary">Роль определяет курсы, которые вы видите, и право публиковать.</Text>
              </VStack>
              <Grid columns={{ minWidth: 220, repeat: 'fit' }} gap={3} align="stretch">
                {DEMO_ROLES.map(role => (
                  <SpotlightCard key={role.id} className="reload-role-light" theme={appearance}
                    spotlightColor="var(--reload-focus)" intensity={0.45} borderGlow={0.7} spotlightSize={200} style={spotlightFrame}>
                  <SelectableCard
                    label={role.title}
                    isSelected={roleId === role.id}
                    onChange={isSelected => {
                      if (isSelected) setRoleId(role.id)
                    }}
                    height="100%">
                    <VStack gap={2}>
                      <Text weight="semibold">{role.title}</Text>
                      <VStack gap={1}>
                        {role.courses.map(course => (
                          <Text key={course} type="supporting" color="secondary">
                            {course}
                          </Text>
                        ))}
                      </VStack>
                      <HStack gap={2} vAlign="center">
                        <StatusDot
                          variant={role.canPublish ? 'success' : 'neutral'}
                          label={role.canPublish ? 'Может публиковать' : 'Без права публикации'}
                        />
                        <Text type="supporting">{role.canPublish ? 'Может публиковать' : 'Без права публикации'}</Text>
                      </HStack>
                    </VStack>
                  </SelectableCard>
                  </SpotlightCard>
                ))}
              </Grid>
            </VStack>

            <TextInput
              label="Код доступа"
              type="password"
              isOptional
              description="Нужен, только если на стенде задан код доступа."
              autoComplete="off"
              value={accessCode}
              onChange={value => {
                setAccessCode(value)
                setCodeError(null)
              }}
              onEnter={() => void submit()}
              status={codeError ? { type: 'error', message: codeError } : undefined}
            />

            {formError && <Banner status="error" title="Войти не удалось" description={formError} />}

            <Button label="Войти" variant="primary" size="lg" isLoading={isSubmitting} onClick={() => void submit()} />
          </VStack>
        </Card>

        <StandStatus />
      </VStack>
    </Center>
  )
}
