import { AlarmClock, Cake, DoorOpen, FileText, Footprints, HeartPulse, Laptop, LogIn, LogOut, Medal, Monitor, PartyPopper, Sofa, Stethoscope, Timer, TreePalm } from 'lucide-react'

// Ícono representativo de cada tipo de evento del calendario
const ICONOS = {
  vacaciones: TreePalm,
  home_office: Laptop,
  llegada_tarde: AlarmClock,
  salida_tarde: LogOut,
  entrada: LogIn,
  salida: LogOut,
  salida_temprana: DoorOpen,
  salida_intermedia: Footprints,
  otro_permiso: FileText,
  permisos: FileText,
  consulta: Stethoscope,
  consulta_medica: Stethoscope,
  incapacidad: HeartPulse,
  festivo: PartyPopper,
  cumpleanos: Cake,
  aniversario: Medal,
  equipo: Monitor,
  salida_equipo: Monitor,
  descanso: Sofa,
  hora_extra: Timer,
}

export default function IconoCategoria({ cat, size = 14, ...props }) {
  const Icono = ICONOS[cat]
  return Icono ? <Icono size={size} aria-hidden="true" {...props} /> : null
}
