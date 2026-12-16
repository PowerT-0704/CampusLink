using System;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;

static class IconBuilder
{
    static byte[] Image(int sz)
    {
        using (var source=File.OpenRead(@"assets\Icon.xaml"))
        using (var output=new MemoryStream())
        {
            var drawing=(FrameworkElement)XamlReader.Load(source);
            drawing.Measure(new Size(sz,sz));
            drawing.Arrange(new Rect(0,0,sz,sz));
            drawing.UpdateLayout();
            var image=new RenderTargetBitmap(sz,sz,96,96,PixelFormats.Pbgra32);
            image.Render(drawing);
            var png=new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(image));
            png.Save(output);
            return output.ToArray();
        }
    }

    [STAThread] static void Main()
    {
        int[] sizes={16,20,24,32,40,48,64,128,256};
        var data=sizes.Select(Image).ToArray();
        using (var writer=new BinaryWriter(File.Create(@"artifacts\cleaner.ico")))
        {
            writer.Write((ushort)0);writer.Write((ushort)1);writer.Write((ushort)sizes.Length);
            int pos=6+16*sizes.Length;
            for(int i=0;i<sizes.Length;i++)
            {
                writer.Write((byte)sizes[i]);writer.Write((byte)sizes[i]);writer.Write((ushort)0);
                writer.Write((ushort)1);writer.Write((ushort)32);
                writer.Write(data[i].Length);writer.Write(pos);
                pos+=data[i].Length;
            }
            foreach(var bytes in data) writer.Write(bytes);
        }
    }
}
