import { createContext, useContext } from 'react'

/** Who is using the Console: an operator (everything) or MITHRA finance (billing, suspensions, read-only accounts). */
export type StaffRole = 'super_admin' | 'billing'
export const StaffRoleContext = createContext<StaffRole>('super_admin')
export const useStaffRole = () => useContext(StaffRoleContext)
