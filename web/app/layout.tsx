import type { Metadata } from 'next';
import './globals.css';
import Sidebar from '../components/Sidebar';

export const metadata: Metadata = {
    title: 'Polymarket Copy Trading v2',
    description: 'Multi-account copy trading dashboard for Polymarket',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
    return (
        <html lang="en" className="dark">
            <body className="bg-bg-primary text-text-primary min-h-screen">
                <Sidebar />
                <main className="ml-56 min-h-screen">
                    <div className="p-6">
                        {children}
                    </div>
                </main>
            </body>
        </html>
    );
}
