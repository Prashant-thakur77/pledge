import Link from 'next/link';
export default function NotFound() {
  return <div className="wrap py-32"><h1>No such page</h1><p className="mt-6 text-lg"><Link className="link" href="/">Go to the start</Link></p></div>;
}
