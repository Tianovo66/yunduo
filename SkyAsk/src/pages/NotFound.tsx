import { Link } from 'react-router-dom';

function NotFound() {
  return (
    <div className='min-h-screen bg-gradient-to-br from-primary-50 via-white to-mist flex items-center justify-center px-4'>
      <div className='text-center max-w-md'>
        <h1 className='text-6xl font-bold text-ink mb-4'>404</h1>
        <p className='text-xl text-ink/60 mb-2'>页面未找到</p>
        <p className='text-sm text-ink/50 mb-8'>
          您访问的页面不存在或已被移动。
        </p>
        <Link
          to='/'
          className='inline-block px-6 py-3 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors'
        >
          返回首页
        </Link>
      </div>
    </div>
  );
}

export default NotFound;
