import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({plugins:[react()],server:{watch:{ignored:['**/src-tauri/**','**/test-results/**']}},build:{target:'safari15.4'},clearScreen:false})
