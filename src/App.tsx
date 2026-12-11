import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom'
import { Home } from './pages/Home'
import { AddMeal } from './pages/AddMeal'
import { AddMenu } from './pages/AddMenu'
import { MealDetail } from './pages/MealDetail'
import { EditMeal } from './pages/EditMeal'
import { Favourites } from './pages/Favourites'
import { History } from './pages/History'
import { Profile } from './pages/Profile'
import { AddProduct } from './pages/AddProduct'
import { ProductDetail } from './pages/ProductDetail'
import { ReceiptScanPage } from './features/receipt/ReceiptScanPage'
import { UpdatePrompt } from './components/UpdatePrompt'
import { DefaultHomeRedirect } from './components/DefaultHomeRedirect'
import { ProfileGate } from './components/ProfileGate'

export default function App() {
  return (
    <BrowserRouter>
      <UpdatePrompt />
      <div className="max-w-sm mx-auto min-h-screen bg-nourish-bg">
        <ProfileGate>
          <Routes>
            <Route path="/" element={<DefaultHomeRedirect />} />
            <Route path="/meals" element={<Home />} />
            <Route path="/adicionar" element={<AddMenu />} />
            <Route path="/add" element={<AddMeal />} />
            <Route path="/meal/:id" element={<MealDetail />} />
            <Route path="/meal/:id/edit" element={<EditMeal />} />
            <Route path="/favourites" element={<Favourites />} />
            <Route path="/history" element={<History />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/add-product" element={<AddProduct />} />
            <Route path="/product/:id" element={<ProductDetail />} />
            <Route path="/receipt" element={<ReceiptScanPage />} />
            {/* Old bookmarks and PWA state (e.g. /plan) land on the meals list. */}
            <Route path="*" element={<Navigate to="/meals" replace />} />
          </Routes>
        </ProfileGate>
      </div>
    </BrowserRouter>
  )
}
